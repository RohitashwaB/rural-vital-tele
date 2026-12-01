'use client';

import { cn } from '@/lib/utils';
import { getNews2Color, getNews2Tier } from '@/lib/webCryptoVerifier';

interface News2TierBadgeProps {
  tier: 'RED' | 'YELLOW' | 'GREEN';
  score?: number;
  size?: 'sm' | 'md' | 'lg';
  showScore?: boolean;
}

export function News2TierBadge({ tier, score, size = 'md', showScore = true }: News2TierBadgeProps) {
  const sizes = {
    sm: 'px-2 py-0.5 text-xs',
    md: 'px-3 py-1 text-sm',
    lg: 'px-4 py-1.5 text-base',
  };

  const colors = {
    RED: 'bg-news2-red/20 text-news2-red border-news2-red/30',
    YELLOW: 'bg-news2-yellow/20 text-news2-yellow border-news2-yellow/30',
    GREEN: 'bg-news2-green/20 text-news2-green border-news2-green/30',
  };

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 font-semibold rounded-full border',
        sizes[size],
        colors[tier]
      )}
      role="status"
      aria-label={`NEWS2 tier: ${tier}${score !== undefined ? `, score ${score}` : ''}`}
    >
      <span className="relative flex h-2 w-2">
        <span
          className="animate-pulse absolute inset-0 rounded-full"
          style={{ backgroundColor: getNews2Color(tier) }}
        />
        <span className="relative rounded-full bg-current h-2 w-2" />
      </span>
      {tier}
      {showScore && score !== undefined && (
        <span className="text-xs opacity-80">({score})</span>
      )}
    </span>
  );
}

export function News2TierBadgeFromScore(score: number, size?: 'sm' | 'md' | 'lg') {
  return <News2TierBadge tier={getNews2Tier(score)} score={score} size={size} />;
}