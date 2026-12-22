'use client';

import { useEffect, useRef, useState } from 'react';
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
  scan(options?: { signal?: AbortSignal }): Promise<void>;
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

interface QrScannerInstance {
  stop(): Promise<void>;
  clear(): void;
}

interface CardScannerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onVerify?: (result: VerificationResult) => void;
  enableNFC?: boolean;
  enableCamera?: boolean;
}

function decodeBase64Bytes(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64.trim()), (c) => c.charCodeAt(0));
}

export function CardScannerModal({
  open,
  onOpenChange,
  onVerify,
  enableNFC = true,
  enableCamera = true,
}: CardScannerModalProps) {
  const [mode, setMode] = useState<'camera' | 'nfc'>(enableCamera ? 'camera' : 'nfc');
  const [result, setResult] = useState<VerificationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('Initializing scanner…');
  const qrCodeReaderRef = useRef<QrScannerInstance | null>(null);
  const onVerifyRef = useRef(onVerify);
  const onOpenChangeRef = useRef(onOpenChange);

  useEffect(() => {
    onVerifyRef.current = onVerify;
    onOpenChangeRef.current = onOpenChange;
  }, [onVerify, onOpenChange]);

  useEffect(() => {
    if (!open) {
      setResult(null);
      setError(null);
      return;
    }
    if (mode === 'camera' && !enableCamera && enableNFC) setMode('nfc');
    if (mode === 'nfc' && !enableNFC && enableCamera) setMode('camera');
  }, [open, mode, enableCamera, enableNFC]);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    let closeTimer: ReturnType<typeof setTimeout> | null = null;
    const abortController = new AbortController();

    const stopQrScanner = async () => {
      const reader = qrCodeReaderRef.current;
      qrCodeReaderRef.current = null;
      if (!reader) return;
      try {
        await reader.stop();
      } catch {
        // Scanner may already be stopped
      }
      try {
        reader.clear();
      } catch {
        // Ignore DOM cleanup errors
      }
    };

    const handleVerification = (verificationResult: VerificationResult) => {
      if (cancelled) return;
      setResult(verificationResult);
      onVerifyRef.current?.(verificationResult);
      if (verificationResult.valid) {
        setError(null);
        setStatusMessage('ECDSA P-256 signature verified.');
        closeTimer = setTimeout(() => {
          if (!cancelled) onOpenChangeRef.current(false);
        }, 1500);
      } else {
        setError(verificationResult.error ?? 'Signature verification failed.');
      }
    };

    if (mode === 'camera' && enableCamera) {
      setError(null);
      setResult(null);
      setStatusMessage('Point the camera at the patient QR card.');

      void (async () => {
        try {
          const { Html5Qrcode } = await import('html5-qrcode');
          if (cancelled) return;
          const reader = new Html5Qrcode('qr-reader');
          qrCodeReaderRef.current = reader;

          await reader.start(
            { facingMode: 'environment' },
            { fps: 10, qrbox: { width: 240, height: 240 } },
            (decodedText: string) => {
              if (cancelled) return;
              void (async () => {
                await stopQrScanner();
                try {
                  const cborBytes = decodeBase64Bytes(decodedText);
                  const verificationResult = await verifyCborCardPayload(cborBytes);
                  handleVerification(verificationResult);
                } catch {
                  if (!cancelled) setError('Invalid QR code payload format.');
                }
              })();
            },
            () => {},
          );
          if (cancelled) {
            await stopQrScanner();
          }
        } catch (err) {
          if (!cancelled) {
            const msg = err instanceof Error ? err.message : 'Camera access denied or unavailable.';
            setError(`Unable to start QR camera: ${msg}`);
          }
        }
      })();
    } else if (mode === 'nfc' && enableNFC) {
      setError(null);
      setResult(null);
      if (typeof window === 'undefined' || !('NDEFReader' in window)) {
        setError('Web NFC is not supported in this browser. Switch to QR Camera.');
        setStatusMessage('Web NFC unavailable.');
      } else {
        setStatusMessage('Hold the patient NFC smart card near the reader.');
        void (async () => {
          try {
            const ndef = new window.NDEFReader!();
            await ndef.scan({ signal: abortController.signal });
            ndef.addEventListener('reading', ({ message }: { message: NDEFMessage }) => {
              void (async () => {
                for (const record of message.records) {
                  if (record.recordType === 'text' || record.recordType === 'mime') {
                    try {
                      const cborBytes =
                        record.recordType === 'text'
                          ? decodeBase64Bytes(new TextDecoder().decode(record.data))
                          : new Uint8Array(
                              record.data.buffer,
                              record.data.byteOffset,
                              record.data.byteLength,
                            );
                      const verificationResult = await verifyCborCardPayload(cborBytes);
                      handleVerification(verificationResult);
                      return;
                    } catch {
                      if (!cancelled) setError('Invalid NFC card payload format.');
                    }
                  }
                }
              })();
            });
            ndef.addEventListener('readingerror', () => {
              if (!cancelled) setError('NFC read error. Please tap the card again.');
            });
          } catch (err) {
            if (!cancelled) {
              const msg = err instanceof Error ? err.message : 'NFC scan failed.';
              setError(`Unable to start NFC scan: ${msg}`);
            }
          }
        })();
      }
    }

    return () => {
      cancelled = true;
      if (closeTimer) clearTimeout(closeTimer);
      abortController.abort();
      void stopQrScanner();
    };
  }, [open, mode, enableCamera, enableNFC]);

  if (!open) return null;

  return (
    <div
      id="scanner-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scanner-modal-title"
      className="fixed inset-0 z-50 bg-on-surface/50 items-center justify-center p-gutter-lg flex"
    >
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

        {enableCamera && enableNFC && (
          <div className="flex gap-gutter-sm" role="tablist" aria-label="Scanner Mode">
            <Button
              type="button"
              variant={mode === 'camera' ? 'primary' : 'outline'}
              className="flex-1"
              onClick={() => setMode('camera')}
            >
              QR Camera
            </Button>
            <Button
              type="button"
              variant={mode === 'nfc' ? 'primary' : 'outline'}
              className="flex-1"
              onClick={() => setMode('nfc')}
            >
              Web NFC Tap
            </Button>
          </div>
        )}

        {mode === 'camera' ? (
          <div className="bg-surface-container border border-outline rounded-md p-gutter-md flex flex-col items-center gap-gutter-sm">
            <div
              id="qr-reader"
              className="w-full min-h-[260px] rounded overflow-hidden bg-black/90"
            />
            <p className="font-body text-body-md text-on-surface-variant text-center">{statusMessage}</p>
          </div>
        ) : (
          <div className="bg-surface-container border border-outline rounded-md p-gutter-xl flex flex-col items-center justify-center gap-gutter-md text-center">
            <span className="material-symbols-outlined text-display-lg text-primary" aria-hidden="true">contactless</span>
            <p className="font-title text-title-md text-on-surface">{statusMessage}</p>
            <p className="font-body text-body-md text-on-surface-variant text-balance">
              Decodes CBOR payload locally and verifies 64-byte ECDSA P-256 signature against cached JWKS in &lt;15 ms.
            </p>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="bg-danger-container border border-danger rounded-md p-gutter-md font-label text-label-md text-on-danger-container"
          >
            {error}
          </div>
        )}

        {result?.valid && (
          <div
            role="status"
            className="bg-success-container border border-primary rounded-md p-gutter-md font-label text-label-md text-on-success-container"
          >
            Verified · Key ID: {result.keyId}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-gutter-md">
          <Button variant="primary" onClick={() => onOpenChange(false)}>
            <span className="text-label-lg">Close</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
