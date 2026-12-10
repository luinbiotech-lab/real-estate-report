import { useEffect, useState } from 'react';
import { publicListingStore } from '../services/publicListingStore';
import { publicMarketPool, type MarketListing } from '../domain/platform/publicMarket';
import { DEMO_LISTINGS, demoAllowed } from './demo';

export interface MarketData { rows: MarketListing[] | null; error: string; demo: boolean }

/** Published operational listings (anon key). Off production, ?demo=1 swaps in the labelled design fixtures. */
export function useMarketListings(): MarketData {
  const demo = typeof window !== 'undefined' && demoAllowed(window.location);
  const [state, setState] = useState<MarketData>({ rows: demo ? DEMO_LISTINGS : null, error: '', demo });
  useEffect(() => {
    if (demo) return undefined;
    let active = true;
    publicListingStore.listPublished()
      .then((records) => { if (active) setState({ rows: publicMarketPool(records.map((r) => ({ publicId: r.publicId, snapshot: r.snapshot, publishedAt: r.publishedAt }))), error: '', demo: false }); })
      .catch(() => { if (active) setState({ rows: [], error: '매물 목록을 불러오지 못했습니다. 잠시 후 다시 열어 주세요.', demo: false }); });
    return () => { active = false; };
  }, [demo]);
  return state;
}
