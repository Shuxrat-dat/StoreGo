"use client";

import { useEffect, useRef } from "react";
import { BARCODE_FORMATS, loadDetector } from "./barcode-camera";

// Видео с камеры телефона: ищет штрихкод в кадре и отдаёт первый найденный. Камера выключается при находке, ошибке и закрытии.
export function CameraScan({ onCode, onError }: { onCode: (code: string) => void; onError: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const callbacks = useRef({ onCode, onError });
  useEffect(() => {
    callbacks.current = { onCode, onError };
  });

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    let stream: MediaStream | undefined;
    const stop = () => {
      stopped = true;
      if (timer !== undefined) window.clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
    (async () => {
      try {
        const Detector = await loadDetector();
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        const video = videoRef.current;
        if (stopped || !video) return stop();
        video.srcObject = stream;
        await video.play();
        const detector = new Detector({ formats: BARCODE_FORMATS });
        let busy = false;
        timer = window.setInterval(async () => {
          if (busy || stopped) return;
          busy = true;
          try {
            const value = (await detector.detect(video))[0]?.rawValue?.trim();
            if (value && !stopped) {
              stop();
              callbacks.current.onCode(value);
            }
          } catch {
            // Кадр не распознан: пробуем на следующем.
          } finally {
            busy = false;
          }
        }, 350);
      } catch {
        stop();
        callbacks.current.onError();
      }
    })();
    return stop;
  }, []);

  return <video ref={videoRef} playsInline muted className="aspect-[4/3] w-full max-w-md rounded-xl bg-black object-cover" />;
}
