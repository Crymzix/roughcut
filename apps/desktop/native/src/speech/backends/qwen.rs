//! Alibaba Cloud Model Studio backend — Qwen-Audio text-to-speech and voice
//! cloning, on the Singapore service.

use std::time::Duration;

use async_trait::async_trait;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use reqwest::{StatusCode, Url};
use serde_json::{json, Value};

use crate::inference::http::{bearer_auth, parse_retry_after, send_with_retry, shared_client};
use crate::speech::backend::SpeechBackend;
use crate::speech::backends::openai::trim_body;
use crate::speech::error::SpeechError;
use crate::speech::synthesizer::{
    check_request, pick_model, AudioFormat, CloneFacts, CloneVoiceRequest, ModelRow,
    SynthesizeRequest, SynthesizeResponse, Synthesizer, Voice, VoiceoverFacts,
};

const PROVIDER: SpeechBackend = SpeechBackend::Qwen;
const API_BASE: &str = "https://dashscope-intl.aliyuncs.com/api/v1/services/audio/tts";
const FLASH: &str = "qwen-audio-3.1-tts-flash";
const PLUS: &str = "qwen-audio-3.1-tts-plus";

/// Must list the ids of `QWEN_VOICEOVER_MODELS` in `shared/inference-models.ts`.
/// The service documents no character cap; this one is the app's own.
pub(crate) const TTS_MODELS: &[ModelRow] = &[
    ModelRow {
        id: FLASH,
        max_chars: 3_000,
        usd_per_million_chars: 1.6,
    },
    ModelRow {
        id: PLUS,
        max_chars: 3_000,
        usd_per_million_chars: 30.0,
    },
];

/// The speaker's agreement is asked for in the app: this service documents no
/// check of its own.
const CLONE: CloneFacts = CloneFacts {
    min_secs: 10,
    max_secs: 20,
    host: "Alibaba Cloud (Singapore)",
    languages: &["en", "zh", "fr", "de", "es", "it", "ja", "ko", "pt", "th"],
    consent_statements: &[],
};

/// `(id, name, accent, gender)`. Both models have these.
const SHARED_VOICES: &[(&str, &str, &str, &str)] = &[
    (
        "longanlingxin_v3.1",
        "Longanlingxin",
        "multilingual",
        "female",
    ),
    ("xunanchuan_v3.1", "Xunanchuan", "multilingual", "male"),
    ("longanhuan_v3.1", "Longanhuan", "multilingual", "female"),
    (
        "longanfengyue_v3.1",
        "Longanfengyue",
        "multilingual",
        "female",
    ),
];
const FLASH_VOICES: &[(&str, &str, &str, &str)] = &[
    ("Ava_v3.1", "Ava", "American", "female"),
    ("Brian_v3.1", "Brian", "American", "male"),
    ("Emily_v3.1", "Emily", "British", "female"),
    ("Eric_v3.1", "Eric", "British", "male"),
    ("David_v3.1", "David", "American", "male"),
    ("Andy_v3.1", "Andy", "American", "male"),
    ("Abby_v3.1", "Abby", "American", "female"),
    ("Annie_v3.1", "Annie", "American", "female"),
    ("Beth_v3.1", "Beth", "American", "female"),
    ("Betty_v3.1", "Betty", "American", "female"),
    ("Cally_v3.1", "Cally", "American", "female"),
    ("Cindy_v3.1", "Cindy", "American", "female"),
    ("Donna_v3.1", "Donna", "American", "female"),
    ("Luna_v3.1", "Luna", "British", "female"),
    ("Luca_v3.1", "Luca", "British", "male"),
    (
        "qwen-audio-3.1-tts-flash-aube_fr",
        "Aube",
        "French",
        "female",
    ),
    (
        "qwen-audio-3.1-tts-flash-lerche_de",
        "Lerche",
        "German",
        "female",
    ),
    (
        "qwen-audio-3.1-tts-flash-albor_es",
        "Albor",
        "Spanish",
        "male",
    ),
    (
        "qwen-audio-3.1-tts-flash-brisa_es_mx",
        "Brisa",
        "Mexican Spanish",
        "female",
    ),
    (
        "qwen-audio-3.1-tts-flash-nagi_ja",
        "Nagi",
        "Japanese",
        "male",
    ),
    (
        "qwen-audio-3.1-tts-flash-haneul_ko",
        "Haneul",
        "Korean",
        "male",
    ),
    (
        "qwen-audio-3.1-tts-flash-sailom_th",
        "Sailom",
        "Thai",
        "male",
    ),
    (
        "qwen-audio-3.1-tts-flash-aurora_pt_br",
        "Aurora",
        "Brazilian Portuguese",
        "male",
    ),
    (
        "qwen-audio-3.1-tts-flash-rugiada_it",
        "Rugiada",
        "Italian",
        "female",
    ),
];

const REQUEST_TIMEOUT: Duration = Duration::from_secs(60);
const TTS_TIMEOUT: Duration = Duration::from_secs(300);
/// The service reviews a new voice before it is usable.
const REVIEW_POLL: Duration = Duration::from_secs(2);
const REVIEW_POLLS: usize = 60;
const PAGE_SIZE: usize = 100;
const MAX_PAGES: usize = 10;

pub struct QwenTts {
    key: String,
    base: String,
    poll: Duration,
    facts: VoiceoverFacts,
}

impl QwenTts {
    pub fn new(key: String, model: Option<&str>) -> Result<Self, String> {
        let row = pick_model(PROVIDER, TTS_MODELS, model)?;
        Ok(Self {
            key,
            base: API_BASE.to_string(),
            poll: REVIEW_POLL,
            facts: VoiceoverFacts {
                provider: PROVIDER,
                model: row.id,
                max_chars: row.max_chars,
                format: AudioFormat::Wav,
                max_style_chars: Some(100),
                usd_per_million_chars: row.usd_per_million_chars,
                clone: Some(CLONE),
            },
        })
    }

    #[cfg(test)]
    pub(crate) fn with_base(mut self, base: &str) -> Self {
        self.base = base.trim_end_matches('/').to_string();
        self.poll = Duration::ZERO;
        self
    }

    async fn call(
        &self,
        path: &str,
        body: &Value,
        timeout: Duration,
    ) -> Result<Value, SpeechError> {
        let url = format!("{}/{path}", self.base);
        let auth = bearer_auth(&self.key);
        let make = || {
            shared_client()
                .post(&url)
                .header("Authorization", &auth)
                .json(body)
        };
        let response = send_with_retry(make, timeout, "Qwen voice").await?;
        let status = response.status();
        let retry_after_s = parse_retry_after(&response);
        let text = response.text().await?;
        if !status.is_success() {
            return Err(map_error(status, retry_after_s, &text));
        }
        serde_json::from_str(&text).map_err(|e| failed(format!("unreadable answer: {e}")))
    }

    async fn enrollment(&self, input: Value) -> Result<Value, SpeechError> {
        let body = json!({ "model": "voice-enrollment", "input": input });
        self.call("customization", &body, REQUEST_TIMEOUT)
            .await
            .map(|mut v| v["output"].take())
    }

    /// The audio's address, moved to HTTPS. It must be on the provider's own
    /// storage: the answer must not send this computer to another address.
    fn audio_url(&self, raw: &str) -> Result<Url, SpeechError> {
        let refuse = || failed("the audio is not on the storage of the service".into());
        let mut url = Url::parse(raw).map_err(|_| refuse())?;
        if cfg!(test) && raw.starts_with(&self.base) {
            return Ok(url);
        }
        let own = url.host_str().is_some_and(|h| h.ends_with(".aliyuncs.com"));
        if !own || !matches!(url.scheme(), "http" | "https") {
            return Err(refuse());
        }
        url.set_scheme("https").map_err(|()| refuse())?;
        Ok(url)
    }
}

fn failed(message: String) -> SpeechError {
    SpeechError::Provider {
        provider: PROVIDER,
        message,
    }
}

/// Up to 10 letters and digits, the only name that the service keeps.
fn prefix_of(name: &str) -> String {
    let prefix: String = name
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .take(10)
        .collect();
    if prefix.is_empty() {
        "voice".into()
    } else {
        prefix.to_ascii_lowercase()
    }
}

/// The name in a clone's id, `<model>-<prefix>-<unique>`.
fn name_in(id: &str, model: &str) -> String {
    id.strip_prefix(model)
        .and_then(|rest| rest.strip_prefix('-'))
        .and_then(|rest| rest.split('-').next())
        .filter(|name| !name.is_empty())
        .unwrap_or(id)
        .to_string()
}

fn clone_of(id: &str, model: &str) -> Voice {
    Voice {
        id: id.to_string(),
        name: name_in(id, model),
        labels: Default::default(),
        preview_url: None,
        cloned: true,
    }
}

#[async_trait]
impl Synthesizer for QwenTts {
    fn facts(&self) -> VoiceoverFacts {
        self.facts
    }

    /// The account's clones for this model, then the fixed voices. A clone
    /// speaks only with the model it was made for.
    async fn voices(&self) -> Result<Vec<Voice>, SpeechError> {
        let mut voices = Vec::new();
        for page in 0..MAX_PAGES {
            let output = self
                .enrollment(
                    json!({ "action": "list_voice", "page_size": PAGE_SIZE, "page_index": page }),
                )
                .await?;
            let rows = output["voice_list"].as_array().cloned().unwrap_or_default();
            voices.extend(
                rows.iter()
                    .filter(|v| v["target_model"] == self.facts.model && v["status"] == "OK")
                    .filter_map(|v| v["voice_id"].as_str())
                    .map(|id| clone_of(id, self.facts.model)),
            );
            if rows.len() < PAGE_SIZE {
                break;
            }
        }
        let more = if self.facts.model == FLASH {
            FLASH_VOICES
        } else {
            &[]
        };
        voices.extend(
            more.iter()
                .chain(SHARED_VOICES)
                .map(|(id, name, accent, gender)| Voice {
                    id: (*id).to_string(),
                    name: (*name).to_string(),
                    labels: [
                        ("accent".to_string(), (*accent).to_string()),
                        ("gender".to_string(), (*gender).to_string()),
                    ]
                    .into(),
                    preview_url: None,
                    cloned: false,
                }),
        );
        Ok(voices)
    }

    async fn synthesize(&self, req: SynthesizeRequest) -> Result<SynthesizeResponse, SpeechError> {
        check_request(&self.facts, &req)?;
        let mut input = json!({
            "text": req.text, "voice": req.voice, "format": "wav", "sample_rate": 24_000,
        });
        if let Some(style) = &req.style {
            input["instruction"] = json!(style);
        }
        let body = json!({ "model": self.facts.model, "input": input });
        let answer = self.call("SpeechSynthesizer", &body, TTS_TIMEOUT).await?;
        let address = answer["output"]["audio"]["url"]
            .as_str()
            .ok_or_else(|| failed("the answer has no audio".into()))?;
        let url = self.audio_url(address)?;
        // The address carries its own signature. The key does not go there.
        let response = send_with_retry(
            || shared_client().get(url.clone()),
            TTS_TIMEOUT,
            "Qwen audio",
        )
        .await?;
        if !response.status().is_success() {
            return Err(failed(format!(
                "the audio could not be downloaded ({})",
                response.status().as_u16()
            )));
        }
        let audio = response.bytes().await?.to_vec();
        if !audio.starts_with(b"RIFF") {
            return Err(failed("the answer is not a WAV file".into()));
        }
        Ok(SynthesizeResponse {
            audio,
            format: AudioFormat::Wav,
        })
    }

    async fn clone_voice(&self, req: CloneVoiceRequest) -> Result<Voice, SpeechError> {
        let language = req.language.as_deref().unwrap_or("en");
        let output = self
            .enrollment(json!({
                "action": "create_voice",
                "target_model": self.facts.model,
                "prefix": prefix_of(&req.name),
                "audio": format!("data:audio/wav;base64,{}", STANDARD.encode(&req.sample_wav)),
                "language_hints": [language],
            }))
            .await?;
        let id = output["voice_id"]
            .as_str()
            .ok_or_else(|| failed("the answer has no voice id".into()))?
            .to_string();
        for _ in 0..REVIEW_POLLS {
            let state = self
                .enrollment(json!({ "action": "query_voice", "voice_id": id }))
                .await?;
            match state["status"].as_str() {
                Some("OK") => return Ok(clone_of(&id, self.facts.model)),
                Some("UNDEPLOYED") => {
                    return Err(failed(
                        "the service refused this sample; record clear speech in a quiet room"
                            .into(),
                    ))
                }
                _ => tokio::time::sleep(self.poll).await,
            }
        }
        Err(failed(
            "the service still reviews the voice; open Voiceover again in some minutes".into(),
        ))
    }

    async fn delete_voice(&self, id: &str) -> Result<(), SpeechError> {
        self.enrollment(json!({ "action": "delete_voice", "voice_id": id }))
            .await
            .map(|_| ())
    }
}

fn map_error(status: StatusCode, retry_after_s: Option<u64>, body: &str) -> SpeechError {
    let v: Value = serde_json::from_str(body).unwrap_or_default();
    let code = v["code"].as_str().unwrap_or("");
    let message = v["message"]
        .as_str()
        .map_or_else(|| trim_body(body), str::to_string);
    let provider = PROVIDER;
    if status == StatusCode::UNAUTHORIZED || code.eq_ignore_ascii_case("InvalidApiKey") {
        return SpeechError::InvalidKey { provider };
    }
    if code.contains("AllocationQuota")
        || code.starts_with("Arrearage")
        || code == "insufficient_quota"
    {
        return SpeechError::QuotaExceeded { provider, message };
    }
    match status {
        StatusCode::FORBIDDEN => SpeechError::PermissionDenied { provider, message },
        StatusCode::TOO_MANY_REQUESTS => SpeechError::RateLimited {
            provider,
            retry_after_s,
        },
        _ => failed(format!(
            "{} {code}: {}",
            status.as_u16(),
            trim_body(&message)
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::inference::http::test_server::{serve, Reply, TestServer};

    fn ok(v: Value) -> Reply {
        Some((200, "", v.to_string()))
    }
    fn speaker(server: &TestServer, model: &str) -> QwenTts {
        QwenTts::new("key-x".into(), Some(model))
            .unwrap()
            .with_base(&server.url)
    }
    fn sent(server: &TestServer, i: usize) -> Value {
        let request = server.requests()[i].clone();
        serde_json::from_str(request.split_once("\r\n\r\n").unwrap().1).unwrap()
    }

    #[test]
    fn audio_comes_only_from_the_providers_storage_and_over_https() {
        let speaker = QwenTts::new("k".into(), Some(FLASH)).unwrap();
        let good = speaker
            .audio_url("http://bucket.oss-ap-southeast-1.aliyuncs.com/a.wav?sig=1")
            .unwrap();
        assert_eq!(
            good.as_str(),
            "https://bucket.oss-ap-southeast-1.aliyuncs.com/a.wav?sig=1"
        );
        for bad in [
            "http://127.0.0.1/a.wav",
            "https://evilaliyuncs.com/a",
            "file:///etc/hosts",
            "https://x.aliyuncs.com.evil.test/a",
        ] {
            assert!(speaker.audio_url(bad).is_err(), "{bad}");
        }
    }

    #[tokio::test]
    async fn speech_sends_the_style_as_an_instruction() {
        let server = serve(vec![Some((
            400,
            "",
            json!({ "code": "InvalidParameter", "message": "no" }).to_string(),
        ))])
        .await;
        let request = SynthesizeRequest {
            text: "Hello.".into(),
            voice: "Ava_v3.1".into(),
            style: Some("calm".into()),
        };
        let err = speaker(&server, FLASH)
            .synthesize(request)
            .await
            .unwrap_err();
        assert!(err.to_string().contains("InvalidParameter"), "{err}");
        assert_eq!(sent(&server, 0)["input"]["instruction"], "calm");
    }

    #[tokio::test]
    async fn only_usable_clones_of_this_model_are_listed() {
        let row = |id: &str, model: &str, status: &str| json!({ "voice_id": id, "target_model": model, "status": status });
        let list = json!({ "output": { "voice_list": [
            row("qwen-audio-3.1-tts-flash-narrator-1a2b", FLASH, "OK"),
            row("qwen-audio-3.1-tts-flash-later-1a2b", FLASH, "DEPLOYING"),
            row("qwen-audio-3.1-tts-plus-other-1a2b", PLUS, "OK"),
        ] } });
        let server = serve(vec![ok(list)]).await;
        let voices = speaker(&server, FLASH).voices().await.unwrap();
        let clones: Vec<&str> = voices
            .iter()
            .filter(|v| v.cloned)
            .map(|v| v.name.as_str())
            .collect();
        assert_eq!(clones, ["narrator"]);
        assert_eq!(voices.len(), 1 + FLASH_VOICES.len() + SHARED_VOICES.len());
    }

    fn request() -> CloneVoiceRequest {
        CloneVoiceRequest {
            name: "Our Narrator 2".into(),
            sample_wav: b"sample".to_vec(),
            consent_wav: None,
            language: Some("fr".into()),
        }
    }

    #[tokio::test]
    async fn a_clone_waits_for_the_review_and_belongs_to_the_model() {
        let created = json!({ "output": { "voice_id": "qwen-audio-3.1-tts-plus-ournarrato-9z" } });
        let state = |s: &str| json!({ "output": { "status": s } });
        let server = serve(vec![ok(created), ok(state("DEPLOYING")), ok(state("OK"))]).await;
        let voice = speaker(&server, PLUS).clone_voice(request()).await.unwrap();
        assert_eq!((voice.name.as_str(), voice.cloned), ("ournarrato", true));
        let input = &sent(&server, 0)["input"];
        assert_eq!(
            (
                &input["target_model"],
                &input["prefix"],
                &input["language_hints"][0]
            ),
            (&json!(PLUS), &json!("ournarrato"), &json!("fr"))
        );
    }

    #[tokio::test]
    async fn a_refused_sample_is_an_error() {
        let server = serve(vec![
            ok(json!({ "output": { "voice_id": "v" } })),
            ok(json!({ "output": { "status": "UNDEPLOYED" } })),
        ])
        .await;
        let err = speaker(&server, PLUS)
            .clone_voice(request())
            .await
            .unwrap_err();
        assert!(err.to_string().contains("refused this sample"), "{err}");
    }

    #[test]
    fn a_name_without_latin_letters_still_makes_a_prefix() {
        assert_eq!(prefix_of("旁白"), "voice");
        assert_eq!(prefix_of("Our Narrator"), "ournarrato");
    }
}
