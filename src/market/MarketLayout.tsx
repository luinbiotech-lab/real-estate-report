import type { ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import './market.css';

/*
 * DA:ON public market shell (2026-12-11, 2단계 플랫폼). Separate app: its own header, styles and pages under /p,
 * sharing only the published snapshot contract with the workspace. Buyers never see workspace navigation.
 */
export default function MarketLayout({ children, demo = false, wide = false }: { children: ReactNode; demo?: boolean; wide?: boolean }) {
  return <div className={`mk-shell ${wide ? 'mk-wide' : ''}`}>
    {demo && <div className="mk-demo-ribbon" role="note">시안 · 예시 매물입니다 (실제 매물 아님)</div>}
    <header className="mk-header">
      <Link to={`/p${demo ? '?demo=1' : ''}`} className="mk-logo" aria-label="DA:ON 홈"><span className="mk-logo-mark">D</span><span className="mk-logo-text"><b>DA:ON</b><small>검증 건물 매물</small></span></Link>
      <nav className="mk-nav" aria-label="주 메뉴">
        <NavLink to={`/p/search${demo ? '?demo=1' : ''}`}>매물 찾기</NavLink>
        <NavLink to={`/p/sell${demo ? '?demo=1' : ''}`}>내 건물 맡기기</NavLink>
      </nav>
      <a className="mk-staff" href="/">중개사 로그인</a>
    </header>
    <main className="mk-main">{children}</main>
    {!wide && <footer className="mk-footer">
      <p><b>DA:ON</b> · 근거가 확인된 상업용 건물 매물</p>
      <p>‘공식확인’은 자료실에 실제로 있는 공적서류와 담당 중개사가 확인한 값에만 붙습니다. 평당가는 매매가를 대지면적으로 나눈 계산값입니다. 계약 전에는 권리관계와 현장을 다시 확인하세요.</p>
    </footer>}
  </div>;
}
