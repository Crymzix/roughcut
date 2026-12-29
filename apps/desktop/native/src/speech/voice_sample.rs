//! A recording of a person's voice → the WAV a cloning service takes: mono,
//! 24 kHz, 16-bit, without the silence before the first word, at most as long
//! as the service reads. The working files are private and removed at the end.

use std::process::Stdio;

use anyhow::{Context, Result};

use crate::ffmpeg::Bound;
use crate::resources::UserComputeCaller;

const RATE_HZ: u32 = 24_000;
const HEADER_BYTES: usize = 44;
/// A recording whose loudest sample is under this holds no usable speech.
const MIN_PEAK: u16 = 1_000;
/// Containers of one file only: a playlist would make ffmpeg open other files.
const FORMATS: &str = "mov,mp4,m4a,matroska,webm,wav,mp3,flac,ogg,aac,aiff,caf";

pub async fn prepare(recording: &[u8], min_secs: u32, max_secs: u32) -> Result<Vec<u8>> {
    let dir = tempfile::Builder::new()
        .prefix("roughcut-voice-")
        .tempdir()?;
    let input = dir.path().join("in");
    let output = dir.path().join("out.wav");
    tokio::fs::write(&input, recording).await?;
    let _permit = crate::resources::user_compute(UserComputeCaller::AudioNormalize, |_| {})
        .await
        .map_err(anyhow::Error::msg)?;
    let result = crate::ffmpeg::command(Bound::watchdog())
        .args(["-y", "-hide_banner", "-nostats", "-loglevel", "error"])
        .args(["-protocol_whitelist", "file", "-format_whitelist", FORMATS])
        .arg("-i")
        .arg(&input)
        .args([
            "-map",
            "0:a:0",
            "-map_metadata",
            "-1",
            "-fflags",
            "+bitexact",
        ])
        .args([
            "-af",
            "silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.1",
        ])
        .args(["-t", &max_secs.to_string()])
        .args(["-ac", "1", "-ar", &RATE_HZ.to_string(), "-c:a", "pcm_s16le"])
        .arg(&output)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .await
        .context("read the recording")?;
    anyhow::ensure!(
        result.status.success(),
        "This file has no sound that can be read. Use a WAV, MP3, M4A or video file."
    );
    let wav = tokio::fs::read(&output).await?;
    let pcm = wav.get(HEADER_BYTES..).unwrap_or_default();
    let secs = pcm.len() as f64 / f64::from(RATE_HZ * 2);
    let peak = pcm
        .as_chunks::<2>()
        .0
        .iter()
        .map(|s| i16::from_le_bytes([s[0], s[1]]).unsigned_abs())
        .max()
        .unwrap_or(0);
    anyhow::ensure!(
        peak >= MIN_PEAK,
        "The recording is too quiet. Speak closer to the microphone, then record again."
    );
    anyhow::ensure!(
        secs >= f64::from(min_secs),
        "The recording has {secs:.0} seconds of speech. It needs at least {min_secs}."
    );
    Ok(wav)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A stereo 48 kHz tone after `silence` seconds of nothing.
    fn recording(silence: usize, tone: usize, amplitude: f32) -> Vec<u8> {
        let rate = 48_000_usize;
        let mut pcm = Vec::new();
        for i in 0..(silence + tone) * rate {
            let v = if i < silence * rate {
                0.0
            } else {
                (i as f32 * 0.03).sin() * amplitude
            };
            let sample = (v * f32::from(i16::MAX)) as i16;
            pcm.extend_from_slice(&sample.to_le_bytes());
            pcm.extend_from_slice(&sample.to_le_bytes());
        }
        let mut wav = Vec::new();
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&(36 + pcm.len() as u32).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        for v in [1u16, 2] {
            wav.extend_from_slice(&v.to_le_bytes());
        }
        wav.extend_from_slice(&(rate as u32).to_le_bytes());
        wav.extend_from_slice(&(rate as u32 * 4).to_le_bytes());
        for v in [4u16, 16] {
            wav.extend_from_slice(&v.to_le_bytes());
        }
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&(pcm.len() as u32).to_le_bytes());
        wav.extend_from_slice(&pcm);
        wav
    }

    #[tokio::test]
    async fn a_sample_is_mono_24k_within_the_limit_and_starts_at_the_speech() {
        if !crate::ffmpeg::ffmpeg_is_installed() {
            return;
        }
        let wav = prepare(&recording(3, 6, 0.5), 1, 4).await.unwrap();
        assert_eq!(&wav[..4], b"RIFF");
        assert_eq!(u16::from_le_bytes([wav[22], wav[23]]), 1);
        assert_eq!(
            u32::from_le_bytes([wav[24], wav[25], wav[26], wav[27]]),
            RATE_HZ
        );
        let secs = (wav.len() - HEADER_BYTES) as f64 / f64::from(RATE_HZ * 2);
        assert!((3.9..=4.1).contains(&secs), "{secs}");
        // Six seconds of tone after three of silence: without the trim, only
        // one of the four seconds would hold sound.
        let start = &wav[HEADER_BYTES..HEADER_BYTES + RATE_HZ as usize];
        assert!(start.iter().any(|b| *b != 0));
    }

    #[tokio::test]
    async fn silence_a_short_sample_and_a_playlist_are_refused() {
        if !crate::ffmpeg::ffmpeg_is_installed() {
            return;
        }
        assert!(prepare(&recording(2, 3, 0.5), 10, 20).await.is_err());
        assert!(prepare(&recording(0, 3, 0.001), 1, 20).await.is_err());
        let list = b"#EXTM3U\n#EXTINF:5,\n/etc/hosts\n#EXT-X-ENDLIST\n";
        assert!(prepare(list, 1, 20).await.is_err());
        assert!(prepare(b"", 1, 20).await.is_err());
    }
}
