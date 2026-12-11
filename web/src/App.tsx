import { NavLink, Outlet } from 'react-router';

export function Layout() {
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="site">
        <NavLink to="/" className="wordmark" aria-label="DropLane home">
          <svg viewBox="0 0 40 24" aria-hidden="true">
            <rect x="1" y="3" width="38" height="20" rx="1.5" />
            <rect x="1" y="3" width="38" height="6" className="lid" />
            <rect x="12" y="12" width="16" height="7" className="lbl" />
          </svg>
          DropLane
        </NavLink>
        <nav aria-label="Main">
          <NavLink to="/" end>
            Releases
          </NavLink>
          <NavLink to="/admin">Admin</NavLink>
        </nav>
      </header>
      <main id="main">
        <Outlet />
      </main>
      <footer className="site-foot">
        <p>
          DropLane is a portfolio project. Products, payments and the other shoppers in this demo are simulated.{' '}
          <a href="https://github.com/pragyaarajputt/droplane">Source on GitHub</a>
        </p>
      </footer>
    </>
  );
}
