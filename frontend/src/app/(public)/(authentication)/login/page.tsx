'use client';

import { LoginForm } from '@/components/form/login-form';

export default function LoginPage() {
  return (
    <main className="bg-surface text-on-surface font-body min-h-[1024px] antialiased flex items-center justify-center p-gutter-xl">
      <div className="w-full max-w-xl flex flex-col gap-gutter-lg">
        <LoginForm />

        {/* Instant NFC Badge / QR Smart-Card Tap Sign-In Card */}
        <section aria-labelledby="nfc-heading" className="bg-surface-lowest border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
          <div className="flex items-center gap-gutter-md">
            <div className="w-12 h-12 rounded bg-primary/10 flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-headline-md text-primary" aria-hidden="true">contactless</span>
            </div>
            <div className="flex flex-col">
              <h2 id="nfc-heading" className="font-headline text-headline-md text-on-surface">Instant NFC Badge / QR Smart-Card Sign-In</h2>
              <span className="font-body text-body-md text-on-surface-variant">Tap your registered smart card or badge to authenticate instantly.</span>
            </div>
          </div>
          <p className="font-body text-body-md text-on-surface-variant">
            This feature requires a registered NFC badge or QR code linked to your account.
            Contact your facility administrator to enroll your credential.
          </p>
        </section>
      </div>
    </main>
  );
}