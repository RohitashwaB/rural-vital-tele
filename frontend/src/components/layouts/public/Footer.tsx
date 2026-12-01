'use client';

import { cn } from '@/lib/utils';

export function Footer() {
  return (
    <footer className="border-t border-slate-700 bg-slate-900/50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
          <div>
            <h3 className="font-semibold text-white mb-3">Rural Vitals</h3>
            <p className="text-sm text-slate-400">
              Offline-capable NEWS2 triage & cryptographic referral system for rural clinics.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-white mb-3">Resources</h3>
            <ul className="space-y-2 text-sm text-slate-400">
              <li><a href="/docs" className="hover:text-white transition-colors">Documentation</a></li>
              <li><a href="/api-docs" className="hover:text-white transition-colors">API Reference</a></li>
              <li><a href="/changelog" className="hover:text-white transition-colors">Changelog</a></li>
            </ul>
          </div>
          <div>
            <h3 className="font-semibold text-white mb-3">Compliance</h3>
            <ul className="space-y-2 text-sm text-slate-400">
              <li><a href="/privacy" className="hover:text-white transition-colors">Privacy Policy</a></li>
              <li><a href="/terms" className="hover:text-white transition-colors">Terms of Service</a></li>
              <li><a href="/btrc" className="hover:text-white transition-colors">BTRC Compliance</a></li>
            </ul>
          </div>
          <div>
            <h3 className="font-semibold text-white mb-3">Contact</h3>
            <ul className="space-y-2 text-sm text-slate-400">
              <li>Health Informatics Division</li>
              <li>DGHS, Mohakhali, Dhaka</li>
              <li><a href="mailto:support@rural-vitals.gov.bd" className="hover:text-white transition-colors">support@rural-vitals.gov.bd</a></li>
            </ul>
          </div>
        </div>
        <div className="mt-8 pt-8 border-t border-slate-700 text-center text-sm text-slate-500">
          <p>© 2026 Rural Vitals Triage System. All rights reserved.</p>
        </div>
      </div>
    </footer>
  );
}