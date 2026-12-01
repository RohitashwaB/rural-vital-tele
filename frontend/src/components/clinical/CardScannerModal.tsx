'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { Camera, Zap, Loader2, CheckCircle, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { verifyCborCardPayload, type VerificationResult } from '@/lib/webCryptoVerifier';
import { cn } from '@/lib/utils';

// NDEFReader type declarations for Web NFC API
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
  removeEventListener(type: 'reading', handler: (event: { message: NDEFMessage }) => void): void;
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
  onVerify: (result: VerificationResult) => void;
  enableNFC?: boolean;
  enableCamera?: boolean;
}

export function CardScannerModal({ open, onOpenChange, onVerify, enableNFC = true, enableCamera = true }: CardScannerModalProps) {
  const [mode, setMode] = useState<'camera' | 'nfc'>('camera');
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState<VerificationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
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
        async (decodedText: string) => {
          await reader.stop();
          stopCamera();
          setScanning(false);

          try {
            const cborBase64 = decodedText;
            const cborBytes = Uint8Array.from(atob(cborBase64), (c) => c.charCodeAt(0));
            const verificationResult = await verifyCborCardPayload(cborBytes);
            setResult(verificationResult);
            onVerify(verificationResult);
            if (verificationResult.valid) {
              setTimeout(() => onOpenChange(false), 2000);
            }
          } catch (e) {
            setError('Invalid QR code format');
            setTimeout(() => setError(null), 3000);
          }
        },
        (error: unknown) => {}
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

      ndef.addEventListener('reading', async ({ message }: { message: NDEFMessage }) => {
        for (const record of message.records) {
          if (record.recordType === 'text') {
            const decoder = new TextDecoder();
            const cborBase64 = decoder.decode(record.data);
            try {
              const cborBytes = Uint8Array.from(atob(cborBase64), (c) => c.charCodeAt(0));
              const verificationResult = await verifyCborCardPayload(cborBytes);
              setResult(verificationResult);
              onVerify(verificationResult);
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
      });
    } catch (e) {
      setError('NFC scan failed');
      setScanning(false);
    }
  }, [scanning, onVerify, onOpenChange]);

  useEffect(() => {
    if (open && mode === 'camera' && enableCamera) {
      startCamera();
      scanQR();
    } else {
      stopCamera();
    }
    return () => stopCamera();
  }, [open, mode, enableCamera, startCamera, scanQR, stopCamera]);

  useEffect(() => {
    return () => {
      if (qrCodeReaderRef.current) {
        (qrCodeReaderRef.current as { stop: () => Promise<void> }).stop().catch(() => {});
      }
    };
  }, []);

  if (!open) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Zap className="h-5 w-5 text-deep-teal" />
              Walk-in Card Verification
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex gap-2" role="tablist">
              <button
                role="tab"
                aria-selected={mode === 'camera'}
                onClick={() => { setMode('camera'); setResult(null); setError(null); }}
                className={cn(
                  'flex-1 py-2 px-4 rounded-lg text-sm font-medium transition-colors',
                  mode === 'camera' ? 'bg-deep-teal text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                )}
                disabled={!enableCamera}
              >
                <Camera className="h-4 w-4 mr-1 inline" /> QR Code
              </button>
              <button
                role="tab"
                aria-selected={mode === 'nfc'}
                onClick={() => { setMode('nfc'); setResult(null); setError(null); }}
                className={cn(
                  'flex-1 py-2 px-4 rounded-lg text-sm font-medium transition-colors',
                  mode === 'nfc' ? 'bg-deep-teal text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                )}
                disabled={!enableNFC || !('NDEFReader' in window)}
              >
                <Zap className="h-4 w-4 mr-1 inline" /> NFC
              </button>
            </div>

            {mode === 'camera' && enableCamera && (
              <div className="relative aspect-video bg-slate-900 rounded-lg overflow-hidden">
                <video
                  ref={videoRef}
                  id="qr-reader"
                  className="w-full h-full object-cover"
                  playsInline
                  muted
                />
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <div className="w-48 h-48 border-2 border-deep-teal/50 rounded-lg" />
                  <div className="absolute bottom-4 text-center text-slate-400 text-sm">
                    Position QR code within frame
                  </div>
                </div>
                {scanning && (
                  <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                    <Loader2 className="h-8 w-8 text-deep-teal animate-spin" />
                  </div>
                )}
              </div>
            )}

            {mode === 'nfc' && enableNFC && (
              <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
                <Zap className={cn('h-16 w-16 text-deep-teal mb-4', scanning && 'animate-pulse')} />
                <p className="text-lg font-medium text-white mb-2">
                  {scanning ? 'Scanning NFC...' : 'Tap patient card to reader'}
                </p>
                <p className="text-slate-400 text-sm">
                  Ensure card is within 2cm of NFC reader
                </p>
                {!scanning && (
                  <Button onClick={scanNFC} className="mt-4" variant="primary">
                    Start NFC Scan
                  </Button>
                )}
              </div>
            )}

            {error && (
              <div className="p-3 bg-news2-red/10 border border-news2-red/30 rounded-lg text-news2-red text-sm" role="alert">
                {error}
              </div>
            )}

            {result && (
              <div className={cn(
                'p-4 rounded-lg',
                result.valid ? 'bg-news2-green/10 border border-news2-green/30' : 'bg-news2-red/10 border border-news2-red/30'
              )}>
                <div className="flex items-center gap-3">
                  {result.valid ? (
                    <CheckCircle className="h-6 w-6 text-news2-green" />
                  ) : (
                    <XCircle className="h-6 w-6 text-news2-red" />
                  )}
                  <div>
                    <p className="font-medium text-white">
                      {result.valid ? 'Card Verified Successfully' : 'Verification Failed'}
                    </p>
                    <p className="text-sm text-slate-400">
                      {result.error || `Key ID: ${result.keyId} • Verified: ${new Date(result.verifiedAt).toLocaleTimeString()}`}
                    </p>
                    {result.payload && (
                      <p className="text-xs text-slate-500 mt-1">
                        Patient: {result.payload.patient_uid} • Tier: {result.payload.vitals.acvpu}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {!result && !scanning && (
              <Button
                onClick={mode === 'camera' ? scanQR : scanNFC}
                variant="primary"
                className="w-full"
                disabled={scanning}
              >
                {mode === 'camera' ? 'Start QR Scan' : 'Start NFC Scan'}
              </Button>
            )}
          </CardContent>
        </Card>
      </DialogContent>
    </Dialog>
  );
}