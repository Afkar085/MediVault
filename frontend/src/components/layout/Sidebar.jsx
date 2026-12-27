import { useContext, useEffect, useRef, useState } from 'react';
import { AppContext } from '../../App';
import Logo from '../common/Logo';
import Icon from '../common/Icon';
import { sectionOf } from './sections';

function Item({ icon, label, on, onClick, ariaLabel }) {
  return (
    <li>
      <button className={'side-item' + (on ? ' on' : '')} aria-current={on ? 'page' : undefined}
        aria-label={ariaLabel} title={label} onClick={onClick}>
        <Icon name={icon} size={22} fill={on} />
        <span className="side-label">{label}</span>
      </button>
    </li>
  );
}

/** Whose records are on screen, with the family and the account one click away. */
function MemberMenu() {
  const { profiles, sel, setSel, navigate, nav } = useContext(AppContext);
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);

  // Closes the way any menu does: a click elsewhere, Escape, or tabbing away.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!rootRef.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('focusin', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('focusin', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const pick = (p) => { setOpen(false); if (p.id !== sel?.id) setSel(p); };
  const name = sel ? sel.name : 'Account';

  return (
    <div className="side-member" ref={rootRef}>
      {open && (
        <div className="side-menu" id="side-menu">
          {profiles.length > 0 && <p className="side-menu-lbl">Family</p>}
          <ul className="side-menu-list">
            {profiles.map(p => (
              <li key={p.id}>
                <button className={'side-menu-row' + (p.id === sel?.id ? ' on' : '')} onClick={() => pick(p)}
                  aria-label={(p.id === sel?.id ? 'Viewing ' : 'Switch to ') + p.name + "'s records"}>
                  <span className={'avatar' + (p.id === sel?.id ? ' avatar-teal' : '')}>{p.name[0].toUpperCase()}</span>
                  <span className="switcher-text"><b>{p.name}</b><small>{p.relationship}</small></span>
                  {p.id === sel?.id && <Icon name="check" size={20} />}
                </button>
              </li>
            ))}
          </ul>
          <button className="side-menu-row side-menu-account" onClick={() => { setOpen(false); navigate('profile'); }}>
            <Icon name="person" size={20} /> Family and account
          </button>
        </div>
      )}
      <button ref={buttonRef} className={'side-who' + (open || sectionOf(nav.page) === 'profile' ? ' on' : '')}
        aria-expanded={open} aria-controls={open ? 'side-menu' : undefined} title={name}
        aria-label={sel ? 'Switch family member or open your account, currently ' + sel.name : 'Your account'}
        onClick={() => setOpen(o => !o)}>
        <span className="avatar avatar-teal">{name[0].toUpperCase()}</span>
        <span className="side-label switcher-text"><b>{name}</b>{sel?.relationship && <small>{sel.relationship}</small>}</span>
        <Icon name="unfold_more" size={20} />
      </button>
    </div>
  );
}

/** The app's navigation on a laptop or desktop. Phones and tablets have TopBar and BottomNav. */
export default function Sidebar({ slim, onToggle }) {
  const { nav, navigate, showUpload } = useContext(AppContext);
  const page = nav.page === 'search' ? 'search' : sectionOf(nav.page);
  return (
    <header className="side">
      <div className="side-top">
        <button className="side-mark" onClick={() => navigate('home')} aria-label="MediVault home">
          <Logo size={28} color="#00236f" />
          <span className="side-label">Medi<em>Vault</em></span>
        </button>
        <button className="side-toggle" onClick={onToggle} aria-expanded={!slim}
          aria-label={slim ? 'Open the sidebar' : 'Close the sidebar'} title={slim ? 'Open the sidebar' : 'Close the sidebar'}>
          <Icon name="dock_to_right" size={22} />
        </button>
      </div>
      <button className="side-add" onClick={() => showUpload()} aria-label="Add a document to the records" title="Add document">
        <Icon name="add" size={22} /> <span className="side-label">Add document</span>
      </button>
      <nav aria-label="Main">
        <ul className="side-list">
          <Item icon="home" label="Home" on={page === 'home'} onClick={() => navigate('home')} />
          <Item icon="calendar_month" label="Visits" on={page === 'journey'} onClick={() => navigate('journey')} />
          <Item icon="search" label="Search" ariaLabel="Search the records" on={page === 'search'} onClick={() => navigate('search')} />
          <Item icon="assignment" label="For doctor" on={page === 'summary'} onClick={() => navigate('summary')} />
        </ul>
      </nav>
      <MemberMenu />
    </header>
  );
}
