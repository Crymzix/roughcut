//! `Synthesizer` capability surface — text in, audio bytes out — and the
//! voiceover facts each provider declares (ADR 0184): its model, voices,
//! per-request character cap and output format. The Voiceover dialog and the
//! MCP tools read these; no layer above the provider keeps a voice list or a
//! limit.
//!
//! Bytes (not paths) on the way out: the `synthesize_speech` tool
//! content-addresses the result, which means it needs the bytes in hand to
//! hash. Letting providers write their own file would force a re-read just
//! to hash, and require each provider to know our cache layout.

use std::collections::BTreeMap;

use async_trait::async_trait;
use serde::{Serialize, Serializer};

use super::backend::SpeechBackend;
use super::error::SpeechError;

/// Audio container/codec a provider returns. Decides the cache-file and
/// `Media/Voiceover/` extension, which matter for OS file associations and for
/// the agent inspecting the path (ffmpeg sniffs either way).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AudioFormat {
    Mp3,
    Wav,
}

impl AudioFormat {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Mp3 => "mp3",
            Self::Wav => "wav",
        }
    }
}

impl Serialize for AudioFormat {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.extension())
    }
}

/// What a voiceover provider's model is and takes. No speed: pace is changed
/// on the placed clip (ADR 0184).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct VoiceoverFacts {
    pub provider: SpeechBackend,
    pub model: &'static str,
    /// Per-request cap on `text`, in characters.
    pub max_chars: usize,
    pub format: AudioFormat,
    /// Cap on `style`, or `None` for a model that takes no direction.
    pub max_style_chars: Option<usize>,
    /// About what the service charges, for the estimate the dialog shows.
    pub usd_per_million_chars: f64,
    /// What a cloned voice needs, or `None` for a provider that makes none.
    pub clone: Option<CloneFacts>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct CloneFacts {
    pub min_secs: u32,
    /// Only this much of a longer sample is sent.
    pub max_secs: u32,
    /// Where the recording goes, as the user reads it.
    pub host: &'static str,
    /// The languages a sample can be in, as primary subtags. Empty for a
    /// provider that does not ask, or that has a sentence for each language.
    pub languages: &'static [&'static str],
    /// `(locale, sentence)`: the speaker must read one on a second recording.
    /// Empty for a provider that asks for none.
    pub consent_statements: &'static [(&'static str, &'static str)],
}

/// One model of a provider with several.
#[derive(Debug, Clone, Copy)]
pub struct ModelRow {
    pub id: &'static str,
    pub max_chars: usize,
    pub usd_per_million_chars: f64,
}

/// The row of the injected `voiceover_model`. None, or an id outside the
/// table, is refused naming the setting that chooses it.
pub fn pick_model(
    provider: SpeechBackend,
    rows: &[ModelRow],
    model: Option<&str>,
) -> Result<ModelRow, String> {
    let model = model.ok_or_else(|| {
        format!("No {provider} voiceover model is selected. Choose one under {provider} in Settings → Voiceover.")
    })?;
    rows.iter().copied().find(|r| r.id == model).ok_or_else(|| {
        format!("{provider} voiceover model {model:?} is unknown. Choose another under {provider} in Settings → Voiceover.")
    })
}

/// One voice a provider offers. `id` is what `synthesize_speech { voice }`
/// takes, exactly as listed (ElevenLabs ids are case-sensitive).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Voice {
    pub id: String,
    pub name: String,
    pub labels: BTreeMap<String, String>,
    pub preview_url: Option<String>,
    /// Made from a recording on this account, so the user can delete it here.
    pub cloned: bool,
}

#[derive(Debug, Clone)]
pub struct SynthesizeRequest {
    pub text: String,
    /// A voice id from the provider's [`Synthesizer::voices`], as given.
    pub voice: String,
    /// How to say it, in words. Never blank.
    pub style: Option<String>,
}

/// Mono 24 kHz 16-bit WAV files, inside the provider's [`CloneFacts`].
pub struct CloneVoiceRequest {
    pub name: String,
    pub sample_wav: Vec<u8>,
    pub consent_wav: Option<Vec<u8>>,
    /// Primary subtag of the language spoken in the sample.
    pub language: Option<String>,
}

#[derive(Debug, Clone)]
pub struct SynthesizeResponse {
    pub audio: Vec<u8>,
    pub format: AudioFormat,
}

#[async_trait]
pub trait Synthesizer: Send + Sync {
    fn facts(&self) -> VoiceoverFacts;
    /// The voices this provider offers the account — static for OpenAI, a
    /// request for ElevenLabs.
    async fn voices(&self) -> Result<Vec<Voice>, SpeechError>;
    async fn synthesize(&self, req: SynthesizeRequest) -> Result<SynthesizeResponse, SpeechError>;
    async fn clone_voice(&self, _req: CloneVoiceRequest) -> Result<Voice, SpeechError> {
        Err(no_clones(self.facts().provider))
    }
    async fn delete_voice(&self, _id: &str) -> Result<(), SpeechError> {
        Err(no_clones(self.facts().provider))
    }
}

fn no_clones(provider: SpeechBackend) -> SpeechError {
    SpeechError::InvalidInput {
        provider,
        message: format!("{provider} does not clone voices here"),
    }
}

/// Refuse what `facts` say the model cannot take — before anything is sent,
/// so the caller hears the limit rather than a provider 400. Voice ids are the
/// provider's to check.
pub fn check_request(facts: &VoiceoverFacts, req: &SynthesizeRequest) -> Result<(), SpeechError> {
    let invalid = |message: String| SpeechError::InvalidInput {
        provider: facts.provider,
        message,
    };
    let who = format!("{} {}", facts.provider, facts.model);
    if req.text.trim().is_empty() {
        return Err(invalid(format!(
            "text is empty; {who} needs words to speak"
        )));
    }
    let chars = req.text.chars().count();
    if chars > facts.max_chars {
        return Err(invalid(format!(
            "text is {chars} characters; {who} takes at most {} per request — split it at paragraph boundaries",
            facts.max_chars
        )));
    }
    if let Some(style) = &req.style {
        let max = facts
            .max_style_chars
            .ok_or_else(|| invalid(format!("{who} takes no style")))?;
        let chars = style.chars().count();
        if chars > max {
            return Err(invalid(format!(
                "style is {chars} characters; {who} takes at most {max}"
            )));
        }
    }
    Ok(())
}

/// Content address of one synthesis: every input that changes the audio —
/// provider, model, voice id (as given, never case-folded), output format and
/// text, then the style when there is one — each length-prefixed so no two requests share a key.
pub fn cache_key(facts: &VoiceoverFacts, req: &SynthesizeRequest) -> String {
    let mut hasher = blake3::Hasher::new();
    for field in [
        facts.provider.as_str(),
        facts.model,
        &req.voice,
        facts.format.extension(),
        &req.text,
    ]
    .into_iter()
    .chain(req.style.as_deref())
    {
        hasher.update(&(field.len() as u64).to_le_bytes());
        hasher.update(field.as_bytes());
    }
    hasher.finalize().to_hex().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    const FACTS: VoiceoverFacts = VoiceoverFacts {
        provider: SpeechBackend::ElevenLabs,
        model: "model-a",
        max_chars: 10,
        format: AudioFormat::Mp3,
        max_style_chars: Some(4),
        usd_per_million_chars: 1.0,
        clone: None,
    };

    fn req(text: &str, voice: &str) -> SynthesizeRequest {
        SynthesizeRequest {
            text: text.into(),
            voice: voice.into(),
            style: None,
        }
    }

    fn styled(style: &str) -> SynthesizeRequest {
        SynthesizeRequest {
            style: Some(style.into()),
            ..req("hello", "voice-a1")
        }
    }

    #[test]
    fn a_style_is_refused_over_its_cap_and_by_a_model_that_takes_none() {
        assert!(check_request(&FACTS, &styled("calm")).is_ok());
        assert!(check_request(&FACTS, &styled("calmer")).is_err());
        let plain = VoiceoverFacts {
            max_style_chars: None,
            ..FACTS
        };
        assert!(check_request(&plain, &styled("calm")).is_err());
    }

    #[test]
    fn audio_format_extensions_match_filenames() {
        assert_eq!(AudioFormat::Mp3.extension(), "mp3");
        assert_eq!(AudioFormat::Wav.extension(), "wav");
        assert_eq!(
            serde_json::to_string(&AudioFormat::Mp3).unwrap(),
            r#""mp3""#
        );
    }

    #[test]
    fn requests_outside_the_facts_are_refused_as_invalid_input() {
        let refused = |r: SynthesizeRequest| match check_request(&FACTS, &r) {
            Err(SpeechError::InvalidInput { message, .. }) => message,
            other => panic!("expected InvalidInput, got {other:?}"),
        };
        let at_cap = "a".repeat(FACTS.max_chars);
        assert!(refused(req("  ", "v")).contains("empty"));
        assert!(check_request(&FACTS, &req(&at_cap, "v")).is_ok());
        assert!(refused(req(&format!("{at_cap}a"), "v"))
            .contains(&format!("at most {}", FACTS.max_chars)));
        // The cap counts characters, not bytes.
        assert!(check_request(&FACTS, &req(&"你".repeat(FACTS.max_chars), "v")).is_ok());
    }

    #[test]
    fn the_cache_key_separates_every_input_and_keeps_voice_case() {
        let base = cache_key(&FACTS, &req("hello", "voice-a1"));
        assert_eq!(base, cache_key(&FACTS, &req("hello", "voice-a1")));
        let differs = [
            cache_key(
                &VoiceoverFacts {
                    provider: SpeechBackend::OpenAi,
                    ..FACTS
                },
                &req("hello", "voice-a1"),
            ),
            cache_key(
                &VoiceoverFacts {
                    model: "model-b",
                    ..FACTS
                },
                &req("hello", "voice-a1"),
            ),
            cache_key(
                &VoiceoverFacts {
                    format: AudioFormat::Wav,
                    ..FACTS
                },
                &req("hello", "voice-a1"),
            ),
            cache_key(&FACTS, &req("hello", "voice-b2")),
            cache_key(&FACTS, &req("hello", "Voice-A1")),
            cache_key(&FACTS, &req("hello!", "voice-a1")),
            cache_key(&FACTS, &styled("calm")),
        ];
        for (i, k) in differs.iter().enumerate() {
            assert_ne!(&base, k, "variant {i} shares the base key");
        }
        // A field boundary cannot be moved between voice and text.
        assert_ne!(
            cache_key(&FACTS, &req("b", "a")),
            cache_key(&FACTS, &req("", "ab"))
        );
    }
}
