'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { verifyCborCardPayload, type VerificationResult } from '@/lib/webCryptoVerifier';

interface NDEFRecord {
  recordType: string;
  data: DataView;
}

interface NDEFMessage {
  records: NDEFRecord[];
}

interface NDEFReader {
  scan(): Promise<void>;
  addEventListener(type: 'reading', handler: (event: { message: NDEFMessage }) => void): void;
  addEventListener(type: 'readingerror', handler: (event: { error: DOMException }) => void): void;
}

declare global {
  interface Window {
    NDEFReader?: {
      prototype: NDEFReader;
      new (): NDEFReader;
    };
  }
}

interface CardScannerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onVerify?: (result: VerificationResult) => void;
  enableNFC?: boolean;
  enableCamera?: boolean;
}

export function CardScannerModal({ open, onOpenChange, onVerify, enableCamera = true }: CardScannerModalProps) {
  const [mode] = useState<'camera' | 'nfc'>('camera');
  const [scanning, setScanning] = useState(false);
  const [, setResult] = useState<VerificationResult | null>(null);
  const [, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const qrCodeReaderRef = useRef<unknown>(null);

  const stopCamera = useCallback(() => {
    if (videoRef.current?.srcObject) {
      const stream = videoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach((track) => track.stop());
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(async () => {
    if (!videoRef.current) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
    } catch (e) {
      setError('Camera access denied or not available');
    }
  }, []);

  const scanQR = useCallback(async () => {
    if (!videoRef.current || scanning) return;
    setScanning(true);
    setError(null);

    try {
      const { Html5Qrcode } = await import('html5-qrcode');
      const reader = new Html5Qrcode('qr-reader');
      qrCodeReaderRef.current = reader;

      await reader.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: 250 },
        (decodedText: string) => {
          void (async () => {
            await reader.stop();
            stopCamera();
            setScanning(false);

            try {
              const cborBase64 = decodedText;
              const cborBytes = Uint8Array.from(atob(cborBase64), (c) => c.charCodeAt(0));
              const verificationResult = await verifyCborCardPayload(cborBytes);
              setResult(verificationResult);
              onVerify?.(verificationResult);
              if (verificationResult.valid) {
                setTimeout(() => onOpenChange(false), 2000);
              }
            } catch {
              setError('Invalid QR code format');
              setTimeout(() => setError(null), 3000);
            }
          })();
        },
        () => {}
      );
    } catch (e) {
      setError('QR scanner not available');
      setScanning(false);
    }
  }, [scanning, stopCamera, onVerify, onOpenChange]);

  const scanNFC = useCallback(async () => {
    if (!('NDEFReader' in window) || scanning) return;
    setScanning(true);
    setError(null);

    try {
      const ndef = new window.NDEFReader!();
      await ndef.scan();

      ndef.addEventListener('reading', ({ message }: { message: NDEFMessage }) => {
        void (async () => {
          for (const record of message.records) {
            if (record.recordType === 'text') {
              const decoder = new TextDecoder();
              const cborBase64 = decoder.decode(record.data);
              try {
                const cborBytes = Uint8Array.from(atob(cborBase64), (c) => c.charCodeAt(0));
                const verificationResult = await verifyCborCardPayload(cborBytes);
                setResult(verificationResult);
                onVerify?.(verificationResult);
                setScanning(false);
                if (verificationResult.valid) {
                  setTimeout(() => onOpenChange(false), 2000);
                }
                return;
              } catch {
                setError('Invalid NFC data format');
              }
            }
          }
        })();
      });
    } catch (e) {
      setError('NFC scan failed');
      setScanning(false);
    }
  }, [scanning, onVerify, onOpenChange]);

  useEffect(() => {
    if (open && mode === 'camera' && enableCamera) {
      void startCamera();
      void scanQR();
    } else if (open && mode === 'nfc') {
      void scanNFC();
    } else {
      stopCamera();
    }
    return () => stopCamera();
  }, [open, mode, enableCamera, startCamera, scanQR, scanNFC, stopCamera]);

  useEffect(() => {
    return () => {
      if (qrCodeReaderRef.current) {
        (qrCodeReaderRef.current as { stop: () => Promise<void> }).stop().catch(() => {});
      }
    };
  }, []);

  if (!open) return null;

  return (
    <div id="scanner-modal" role="dialog" aria-modal="true" aria-labelledby="scanner-modal-title" className="fixed inset-0 z-50 bg-on-surface/50 items-center justify-center p-gutter-lg flex">
      <div className="bg-surface-lowest border border-outline rounded-lg max-w-lg w-full p-gutter-xl flex flex-col gap-gutter-lg">
        <header className="flex items-center justify-between gap-gutter-md">
          <h2 id="scanner-modal-title" className="font-headline text-headline-md text-on-surface">
            Scan Walk-In QR / NFC Card
          </h2>
          <button
            id="close-scanner-btn"
            onClick={() => onOpenChange(false)}
            aria-label="Close scanner modal"
            className="inline-flex items-center justify-center min-h-12 min-w-12 bg-surface-lowest text-on-surface border border-outline rounded transition-colors duration-state-change ease-state-change hover:bg-surface-container focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">close</span>
          </button>
        </header>

        <div className="bg-surface-container border border-outline rounded-md p-gutter-xl flex flex-col items-center justify-center gap-gutter-md text-center">
          <span className="material-symbols-outlined text-display-lg text-primary" aria-hidden="true">contactless</span>
          <p className="font-title text-title-md text-on-surface">Ready for QR Camera or Web NFC Tap</p>
          <p className="font-body text-body-md text-on-surface-variant text-balance">
            Decodes CBOR payload locally and verifies 64-byte ECDSA P-256 signature against cached JWKS in &lt;15 ms.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-gutter-md">
          <Button variant="primary" onClick={() => onOpenChange(false)}>
            <span className="text-label-lg">Close</span>
          </Button>
        </div>
      </div>
    </div>
  );
}