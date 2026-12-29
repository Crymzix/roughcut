import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { VOICE_SAMPLE_MAX_BYTES } from "../../shared/voiceSample";

/// Time for a breath before the first word, which the app cuts off.
const LEAD_SECS = 5;

interface Props {
  label: string;
  /// The recorder stops by itself after this many seconds of speech.
  maxSecs: number;
  value: Blob | null;
  onChange: (next: Blob | null) => void;
  disabled: boolean;
  /// Offer a file as well as the microphone.
  allowFile?: boolean;
}

/// One recording of a voice, from the microphone or a file, that the user can
/// hear before it goes anywhere.
export function VoiceSample({ label, maxSecs, value, onChange, disabled, allowFile = false }: Props) {
  const { t } = useTranslation();
  const [elapsed, setElapsed] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [url, setUrl] = useState("");
  const recorder = useRef<MediaRecorder | null>(null);
  const live = useRef(true);
  const file = useRef<HTMLInputElement>(null);
  const recording = elapsed !== null;

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      recorder.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (!value) return setUrl("");
    const next = URL.createObjectURL(value);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [value]);

  useEffect(() => {
    if (elapsed === null) return;
    if (elapsed >= maxSecs + LEAD_SECS) return recorder.current?.stop();
    const timer = setTimeout(() => setElapsed((s) => (s === null ? null : s + 1)), 1000);
    return () => clearTimeout(timer);
  }, [elapsed, maxSecs]);

  const start = async () => {
    setError("");
    onChange(null);
    let stream: MediaStream | null = null;
    try {
      const access = await window.api.recording.permissions("microphone");
      if (!access.microphone) return setError(t("voice_clone.mic_denied"));
      // The cleaned voice of a call is not the person's voice.
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      const input = stream;
      const release = () => input.getTracks().forEach((track) => track.stop());
      if (!live.current) return release();
      const next = new MediaRecorder(input, { audioBitsPerSecond: 256_000 });
      const parts: Blob[] = [];
      next.ondataavailable = (e) => parts.push(e.data);
      next.onstop = () => {
        release();
        recorder.current = null;
        if (!live.current) return;
        setElapsed(null);
        onChange(new Blob(parts, { type: next.mimeType }));
      };
      next.start();
      recorder.current = next;
      setElapsed(0);
    } catch {
      stream?.getTracks().forEach((track) => track.stop());
      if (live.current) setError(t("voice_clone.mic_failed"));
    }
  };

  const pick = (chosen: File | undefined) => {
    if (!chosen) return;
    if (chosen.size > VOICE_SAMPLE_MAX_BYTES) return setError(t("voice_clone.file_too_large"));
    setError("");
    onChange(chosen);
  };

  return (
    <div className="new-project-row" role="group" aria-label={label}>
      <span>{label}</span>
      <div className="voice-sample-row">
        <Button
          size="sm"
          variant={recording ? "destructive" : "outline"}
          disabled={disabled}
          onClick={() => (recording ? recorder.current?.stop() : void start())}
        >
          {recording
            ? t("voice_clone.stop", { secs: elapsed })
            : value
              ? t("voice_clone.record_again")
              : t("voice_clone.record")}
        </Button>
        {allowFile && (
          <>
            <Button size="sm" variant="outline" disabled={disabled || recording} onClick={() => file.current?.click()}>
              {t("voice_clone.choose_file")}
            </Button>
            <input
              ref={file}
              type="file"
              accept="audio/*,video/*"
              hidden
              aria-label={t("voice_clone.choose_file")}
              onChange={(e) => {
                pick(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </>
        )}
        {url && !recording && <audio controls src={url} />}
      </div>
      {error && <p className="new-project-error">{error}</p>}
    </div>
  );
}
