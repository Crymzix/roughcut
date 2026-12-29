//! Google Gemini backend — text-to-speech and voice replication on the Gemini
//! API's `interactions` and `voices` endpoints.

use std::time::Duration;

use async_trait::async_trait;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use reqwest::StatusCode;
use serde_json::{json, Value};

use crate::inference::http::{parse_retry_after, send_with_retry, shared_client};
use crate::speech::backend::SpeechBackend;
use crate::speech::backends::openai::trim_body;
use crate::speech::error::SpeechError;
use crate::speech::synthesizer::{
    check_request, pick_model, AudioFormat, CloneFacts, CloneVoiceRequest, ModelRow,
    SynthesizeRequest, SynthesizeResponse, Synthesizer, Voice, VoiceoverFacts,
};

const PROVIDER: SpeechBackend = SpeechBackend::Gemini;
const API_BASE: &str = "https://generativelanguage.googleapis.com/v1beta";

/// Must list the ids of `GEMINI_VOICEOVER_MODELS` in `shared/inference-models.ts`.
///
/// The service ends an answer at 16,384 audio tokens (about 11 minutes). A
/// Chinese script takes most of that in 3,000 characters.
///
/// The price is the one from 2027-01-01, at 25 tokens and about 15 English
/// characters for each second.
pub(crate) const TTS_MODELS: &[ModelRow] = &[
    ModelRow {
        id: "gemini-3.8-flash-tts",
        max_chars: 3_000,
        usd_per_million_chars: 30.0,
    },
    ModelRow {
        id: "gemini-3.8-flash-lite-tts",
        max_chars: 3_000,
        usd_per_million_chars: 20.0,
    },
];

/// Google refuses a recording that does not say exactly one of these.
const CONSENT: &[(&str, &str)] = &[
    ("en-US", "I am the owner of this voice and I consent to Google using this voice to create a synthetic voice model."),
    ("zh-CN", "我是此声音的拥有者并授权谷歌使用此声音创建语音合成模型"),
    ("es-ES", "Soy el propietario de esta voz y doy mi consentimiento para que Google la utilice para crear un modelo de voz sintética."),
    ("fr-FR", "Je suis le propriétaire de cette voix et j'autorise Google à utiliser cette voix pour créer un modèle de voix synthétique."),
    ("de-DE", "Ich bin der Eigentümer dieser Stimme und bin damit einverstanden, dass Google diese Stimme zur Erstellung eines synthetischen Stimmmodells verwendet."),
    ("ja-JP", "私はこの音声の所有者であり、Googleがこの音声を使用して音声合成モデルを作成することを承認します。"),
    ("ko-KR", "나는 이 음성의 소유자이며 구글이 이 음성을 사용하여 음성 합성 모델을 생성할 것을 허용합니다."),
    ("pt-BR", "Eu sou o proprietário desta voz e autorizo o Google a usá-la para criar um modelo de voz sintética."),
    ("it-IT", "Sono il proprietario di questa voce e acconsento che Google la utilizzi per creare un modello di voce sintetica."),
    ("th-TH", "ฉันเป็นเจ้าของเสียงนี้ และฉันยินยอมให้ Google ใช้เสียงนี้เพื่อสร้างแบบจำลองเสียงสังเคราะห์"),
];
const CLONE: CloneFacts = CloneFacts {
    min_secs: 10,
    max_secs: 30,
    host: "Google Gemini",
    languages: &[],
    consent_statements: CONSENT,
};

/// The studio voices, `(id, character)`, as Google documents them.
const STUDIO_VOICES: &[(&str, &str)] = &[
    ("Sulafat", "Warm"),
    ("Achird", "Friendly"),
    ("Charon", "Informative"),
    ("Kore", "Firm"),
    ("Puck", "Upbeat"),
    ("Aoede", "Breezy"),
    ("Algieba", "Smooth"),
    ("Gacrux", "Mature"),
    ("Zubenelgenubi", "Casual"),
    ("Vindemiatrix", "Gentle"),
    ("Zephyr", "Bright"),
    ("Fenrir", "Excitable"),
    ("Leda", "Youthful"),
    ("Orus", "Firm"),
    ("Callirrhoe", "Easy-going"),
    ("Autonoe", "Bright"),
    ("Enceladus", "Breathy"),
    ("Iapetus", "Clear"),
    ("Umbriel", "Easy-going"),
    ("Despina", "Smooth"),
    ("Erinome", "Clear"),
    ("Algenib", "Gravelly"),
    ("Rasalgethi", "Informative"),
    ("Laomedeia", "Upbeat"),
    ("Achernar", "Soft"),
    ("Alnilam", "Firm"),
    ("Schedar", "Even"),
    ("Pulcherrima", "Forward"),
    ("Sadachbia", "Lively"),
    ("Sadaltager", "Knowledgeable"),
];

const VOICES_TIMEOUT: Duration = Duration::from_secs(30);
const CLONE_TIMEOUT: Duration = Duration::from_secs(120);
const TTS_TIMEOUT: Duration = Duration::from_secs(300);

pub struct GeminiTts {
    key: String,
    base: String,
    facts: VoiceoverFacts,
}

impl GeminiTts {
    pub fn new(key: String, model: Option<&str>) -> Result<Self, String> {
        let row = pick_model(PROVIDER, TTS_MODELS, model)?;
        Ok(Self {
            key,
            base: API_BASE.to_string(),
            facts: VoiceoverFacts {
                provider: PROVIDER,
                model: row.id,
                max_chars: row.max_chars,
                format: AudioFormat::Wav,
                max_style_chars: Some(200),
                usd_per_million_chars: row.usd_per_million_chars,
                clone: Some(CLONE),
            },
        })
    }

    #[cfg(test)]
    pub(crate) fn with_base(mut self, base: &str) -> Self {
        self.base = base.trim_end_matches('/').to_string();
        self
    }

    /// One JSON request. `body` `None` sends none.
    async fn call(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<&Value>,
        timeout: Duration,
    ) -> Result<Value, SpeechError> {
        let url = format!("{}/{path}", self.base);
        let make = || {
            let request = shared_client()
                .request(method.clone(), &url)
                .header("x-goog-api-key", &self.key);
            match body {
                Some(b) => request.json(b),
                None => request,
            }
        };
        let response = send_with_retry(make, timeout, "Gemini voice").await?;
        let status = response.status();
        let retry_after_s = parse_retry_after(&response);
        let text = response.text().await?;
        if !status.is_success() {
            return Err(map_error(status, retry_after_s, &text));
        }
        if text.trim().is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_str(&text).map_err(|e| failed(format!("unreadable answer: {e}")))
    }
}

fn failed(message: String) -> SpeechError {
    SpeechError::Provider {
        provider: PROVIDER,
        message,
    }
}

fn text_of(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// A voice of this account: replicated, or designed in AI Studio.
fn own_voice(v: &Value) -> Option<Voice> {
    let id = text_of(v, "id").filter(|id| id.starts_with("voice_"))?;
    let kind = text_of(v, "type")?;
    Some(Voice {
        name: text_of(v, "display_name").unwrap_or_else(|| id.clone()),
        cloned: kind == "replicated",
        labels: Default::default(),
        preview_url: None,
        id,
    })
}

#[async_trait]
impl Synthesizer for GeminiTts {
    fn facts(&self) -> VoiceoverFacts {
        self.facts
    }

    /// The account's voices, then the studio voices. The service lists the
    /// account's first and keeps at most 200, so one page has them all.
    async fn voices(&self) -> Result<Vec<Voice>, SpeechError> {
        let page = self
            .call(
                reqwest::Method::GET,
                "voices?page_size=200",
                None,
                VOICES_TIMEOUT,
            )
            .await?;
        let own = page
            .get("voices")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(own_voice);
        let studio = STUDIO_VOICES.iter().map(|(id, character)| Voice {
            id: (*id).to_string(),
            name: (*id).to_string(),
            labels: [("character".to_string(), (*character).to_string())].into(),
            preview_url: None,
            cloned: false,
        });
        Ok(own.chain(studio).collect())
    }

    async fn synthesize(&self, req: SynthesizeRequest) -> Result<SynthesizeResponse, SpeechError> {
        check_request(&self.facts, &req)?;
        let mut content = json!({ "type": "text", "text": req.text });
        if let Some(style) = &req.style {
            content["annotations"] = json!([{ "type": "speech_metadata", "style": style }]);
        }
        let body = json!({
            "model": self.facts.model,
            "input": [{ "type": "user_input", "content": [content] }],
            "response_format": { "type": "audio" },
            "generation_config": { "speech_config": [{ "voice": req.voice }] },
            "store": false,
        });
        let answer = self
            .call(
                reqwest::Method::POST,
                "interactions",
                Some(&body),
                TTS_TIMEOUT,
            )
            .await?;
        // A cut-off answer still has audio: the start of the script only.
        if let Some(status) = text_of(&answer, "status").filter(|s| s != "completed") {
            return Err(failed(format!(
                "the voiceover is not complete ({status}); try a shorter script"
            )));
        }
        let data = answer
            .get("steps")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter(|s| s["type"] == "model_output")
            .filter_map(|s| s.get("content").and_then(Value::as_array))
            .flatten()
            .filter(|c| c["type"] == "audio")
            .filter_map(|c| c.get("data").and_then(Value::as_str))
            .next_back()
            .ok_or_else(|| failed("the answer has no audio".into()))?;
        let audio = STANDARD
            .decode(data)
            .map_err(|e| failed(format!("unreadable audio: {e}")))?;
        if !audio.starts_with(b"RIFF") {
            return Err(failed("the answer is not a WAV file".into()));
        }
        Ok(SynthesizeResponse {
            audio,
            format: AudioFormat::Wav,
        })
    }

    async fn clone_voice(&self, req: CloneVoiceRequest) -> Result<Voice, SpeechError> {
        let consent = req
            .consent_wav
            .as_ref()
            .ok_or_else(|| SpeechError::InvalidInput {
                provider: PROVIDER,
                message:
                    "Google Gemini needs a recording in which the speaker reads the consent sentence"
                        .into(),
            })?;
        let wav =
            |bytes: &[u8]| json!({ "mime_type": "audio/wav", "data": STANDARD.encode(bytes) });
        let body = json!({
            "store": true,
            "voice": {
                "model": self.facts.model,
                "type": "replicated",
                "display_name": req.name,
                "replicated": { "source_audio": wav(&req.sample_wav), "consent_audio": wav(consent) },
            },
        });
        let answer = self
            .call(reqwest::Method::POST, "voices", Some(&body), CLONE_TIMEOUT)
            .await?;
        let id =
            text_of(&answer, "id").ok_or_else(|| failed("the answer has no voice id".into()))?;
        Ok(Voice {
            id,
            name: req.name,
            labels: Default::default(),
            preview_url: None,
            cloned: true,
        })
    }

    async fn delete_voice(&self, id: &str) -> Result<(), SpeechError> {
        let bare = id.strip_prefix("voice_").unwrap_or("");
        if bare.is_empty()
            || !bare
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
        {
            return Err(SpeechError::InvalidInput {
                provider: PROVIDER,
                message: format!("{id:?} is not a voice of this account"),
            });
        }
        self.call(
            reqwest::Method::DELETE,
            &format!("voices/{id}"),
            None,
            VOICES_TIMEOUT,
        )
        .await
        .map(|_| ())
    }
}

/// Google answers a wrong key with 400, and `interactions` puts the error
/// object in a list.
fn map_error(status: StatusCode, retry_after_s: Option<u64>, body: &str) -> SpeechError {
    let v: Value = serde_json::from_str(body).unwrap_or_default();
    let error = v.get(0).unwrap_or(&v).get("error").cloned();
    let error = error.unwrap_or_default();
    let message = text_of(&error, "message").unwrap_or_else(|| trim_body(body));
    let bad_key = error
        .get("details")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .any(|d| d["reason"] == "API_KEY_INVALID");
    let provider = PROVIDER;
    match status {
        _ if bad_key => SpeechError::InvalidKey { provider },
        StatusCode::UNAUTHORIZED => SpeechError::InvalidKey { provider },
        StatusCode::FORBIDDEN => SpeechError::PermissionDenied { provider, message },
        StatusCode::TOO_MANY_REQUESTS if message.contains("quota") => {
            SpeechError::QuotaExceeded { provider, message }
        }
        StatusCode::TOO_MANY_REQUESTS => SpeechError::RateLimited {
            provider,
            retry_after_s,
        },
        _ => failed(format!("{}: {}", status.as_u16(), trim_body(&message))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::inference::http::test_server::{serve, TestServer};

    fn speaker(server: &TestServer) -> GeminiTts {
        GeminiTts::new("key-x".into(), Some(TTS_MODELS[0].id))
            .unwrap()
            .with_base(server.url.trim_end_matches("/v1/test"))
    }
    fn say(style: Option<&str>) -> SynthesizeRequest {
        SynthesizeRequest {
            text: "Hello.".into(),
            voice: "Kore".into(),
            style: style.map(str::to_string),
        }
    }
    fn sent(server: &TestServer, i: usize) -> Value {
        let request = server.requests()[i].clone();
        serde_json::from_str(request.split_once("\r\n\r\n").unwrap().1).unwrap()
    }
    fn spoken(status: &str) -> String {
        json!({ "status": status, "steps": [
            { "type": "thought", "content": [] },
            { "type": "model_output", "content": [{ "type": "audio", "data": STANDARD.encode(b"RIFFxx") }] },
        ] })
        .to_string()
    }

    #[tokio::test]
    async fn speech_sends_the_voice_and_the_style_and_keeps_nothing_at_google() {
        let server = serve(vec![
            Some((200, "", spoken("completed"))),
            Some((200, "", spoken("completed"))),
        ])
        .await;
        let audio = speaker(&server)
            .synthesize(say(Some("calm")))
            .await
            .unwrap();
        assert_eq!(
            (audio.audio.as_slice(), audio.format),
            (b"RIFFxx".as_slice(), AudioFormat::Wav)
        );
        let body = sent(&server, 0);
        assert_eq!(body["store"], false);
        assert_eq!(
            body["generation_config"]["speech_config"][0]["voice"],
            "Kore"
        );
        assert_eq!(
            body["input"][0]["content"][0]["annotations"][0]["style"],
            "calm"
        );
        speaker(&server).synthesize(say(None)).await.unwrap();
        assert!(sent(&server, 1)["input"][0]["content"][0]
            .get("annotations")
            .is_none());
    }

    #[tokio::test]
    async fn a_cut_off_voiceover_is_refused() {
        let server = serve(vec![Some((200, "", spoken("incomplete")))]).await;
        let err = speaker(&server).synthesize(say(None)).await.unwrap_err();
        assert!(err.to_string().contains("not complete"), "{err}");
    }

    #[tokio::test]
    async fn own_voices_come_first_and_only_a_replicated_one_is_a_clone() {
        let page = json!({ "voices": [
            { "type": "replicated", "id": "voice_a", "display_name": "Mine" },
            { "type": "prompted", "id": "voice_b", "display_name": "Designed" },
            { "type": "prebuilt", "id": "Puck" },
        ] });
        let server = serve(vec![Some((200, "", page.to_string()))]).await;
        let voices = speaker(&server).voices().await.unwrap();
        assert_eq!(voices.len(), 2 + STUDIO_VOICES.len());
        assert_eq!((voices[0].name.as_str(), voices[0].cloned), ("Mine", true));
        assert!(voices[1..].iter().all(|v| !v.cloned));
    }

    #[tokio::test]
    async fn a_clone_needs_the_consent_recording_and_sends_both() {
        let server = serve(vec![Some((
            200,
            "",
            json!({ "id": "voice_new" }).to_string(),
        ))])
        .await;
        let request = |consent_wav| CloneVoiceRequest {
            name: "Mine".into(),
            sample_wav: b"sample".to_vec(),
            consent_wav,
            language: None,
        };
        assert!(speaker(&server).clone_voice(request(None)).await.is_err());
        assert_eq!(server.hits(), 0);
        let voice = speaker(&server)
            .clone_voice(request(Some(b"consent".to_vec())))
            .await
            .unwrap();
        assert_eq!((voice.id.as_str(), voice.cloned), ("voice_new", true));
        let replicated = &sent(&server, 0)["voice"]["replicated"];
        assert_eq!(
            replicated["source_audio"]["data"],
            STANDARD.encode(b"sample")
        );
        assert_eq!(
            replicated["consent_audio"]["data"],
            STANDARD.encode(b"consent")
        );
    }

    #[tokio::test]
    async fn only_an_own_voice_id_reaches_the_delete_request() {
        let server = serve(vec![Some((200, "", String::new()))]).await;
        for id in ["Kore", "voice_", "voice_a/../b", "voice_a?x=1"] {
            assert!(speaker(&server).delete_voice(id).await.is_err(), "{id}");
        }
        assert_eq!(server.hits(), 0);
        speaker(&server).delete_voice("voice_a1").await.unwrap();
        assert!(server.requests()[0].starts_with("DELETE /voices/voice_a1 "));
    }

    #[test]
    fn a_wrong_key_is_named_in_both_shapes_that_google_answers() {
        let one =
            json!({ "error": { "message": "no", "details": [{ "reason": "API_KEY_INVALID" }] } });
        for body in [one.to_string(), json!([one]).to_string()] {
            assert!(matches!(
                map_error(StatusCode::BAD_REQUEST, None, &body),
                SpeechError::InvalidKey { .. }
            ));
        }
    }
}
