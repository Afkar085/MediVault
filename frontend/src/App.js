import { useState, useEffect, useCallback, useRef, createContext, useMemo, lazy, Suspense } from 'react';
import './index.css';
import API, { setSessionExpiredHandler, setServerWakingHandler, setServerAwakeHandler } from './api';
import { demoAskedForByLink, isDemo, setDemo } from './demo';
import { clearSession, hasSession } from './session';
import { buildDocGroups, drN, isPending, isUnchecked, recentVisits, timeOf } from './utils/format';
import { validateFiles, describeRejections, uploadErrorMessage } from './utils/uploads';
import { postFiles, resumeReading, startReading } from './utils/sendFiles';
import useVisibleViewport from './hooks/useVisibleViewport';
import useDesktop from './hooks/useDesktop';

import AuthScreen from './components/auth/AuthScreen';
import Sidebar from './components/layout/Sidebar';
import TopBar from './components/layout/TopBar';
import BottomNav from './components/layout/BottomNav';
import Dashboard from './components/dashboard/Dashboard';
import Toast from './components/common/Toast';
import { CannotLoad, LoadingPage } from './components/common/ui';

// Everything past the dashboard is loaded on demand, so the first screen does
// not wait on code for screens nobody has opened yet. Each chunk is then
// prefetched while the browser is idle (see usePrefetchedScreens below), so a
// tap still goes straight there: the split costs download time at startup,
// not when you navigate.
const lazyScreens = {
  doctors: () => import('./components/doctors/DoctorsPage'),
  doctorDetail: () => import('./components/visits/DoctorDetailPage'),
  visitDetail: () => import('./components/visits/VisitDetailPage'),
  journey: () => import('./components/journey/HealthJourneyScreen'),
  search: () => import('./components/search/SearchPage'),
  summary: () => import('./components/summary/SummaryPage'),
  labs: () => import('./components/labs/LabsPage'),
  profile: () => import('./components/profile/ProfilePage'),
  review: () => import('./components/review/ReviewPage'),
  record: () => import('./components/records/RecordModal'),
  add: () => import('./components/upload/AddSheet'),
  reviewCard: () => import('./components/review/ReviewCard'),
};

const DoctorsPage = lazy(lazyScreens.doctors);
const DoctorDetailPage = lazy(lazyScreens.doctorDetail);
const VisitDetailPage = lazy(lazyScreens.visitDetail);
const HealthJourneyScreen = lazy(lazyScreens.journey);
const SearchPage = lazy(lazyScreens.search);
const SummaryPage = lazy(lazyScreens.summary);
const LabsPage = lazy(lazyScreens.labs);
const ProfilePage = lazy(lazyScreens.profile);
const ReviewPage = lazy(lazyScreens.review);
const RecordModal = lazy(lazyScreens.record);
const AddSheet = lazy(lazyScreens.add);
const ReviewCard = lazy(lazyScreens.reviewCard);

const idle = (fn) => (window.requestIdleCallback
  ? window.requestIdleCallback(fn, { timeout: 3000 })
  : setTimeout(fn, 1200));

/** Pull every on-demand screen down once the first one has painted. */
function usePrefetchedScreens() {
  useEffect(() => {
    let cancelled = false;
    idle(() => {
      if (cancelled) return;
      Object.values(lazyScreens).forEach(load => { load().catch(() => {}); });
    });
    return () => { cancelled = true; };
  }, []);
}

// Nothing visible: the chunks are prefetched and arrive in a few milliseconds,
// and a spinner that flashes for one frame reads as jank, not as progress.
const Loading = null;

export const AppContext = createContext(null);

const POLL = 4000;
const STALE_AFTER = 60 * 1000;

// Whether the desktop sidebar is folded to icons. Per device, like any app's.
const savedSlim = () => {
  try { return localStorage.getItem('mv_sidebar') === 'slim'; } catch (e) { return false; }
};

const savedMember = () => {
  try { return localStorage.getItem('mv_member'); } catch (e) { return null; }
};

// The backend gives a background OCR job 10 minutes before declaring it failed.
// Polling past that just burns battery and requests, so we stop and let the
// user refresh, the server will have settled the record's status by then.
const POLL_LIMIT = Math.ceil((11 * 60 * 1000) / POLL);

const TOP_PAGES = new Set(['home', 'journey', 'search', 'summary', 'profile']);

// What a history entry may carry: the page and small navigation params. Never
// record contents (see the note on navigate below).
const pageState = (page, params = {}) => ({ kind: 'page', page, params });

function MainApp({ onLogout }) {
  const [profiles, setProfiles] = useState([]);
  const [sel, setSel] = useState(null);
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [nav, setNav] = useState(() => {
    // A reload keeps you where you were instead of dropping you on Home.
    const s = window.history.state;
    if (s && (s.kind === 'page' || s.kind === 'modal') && s.page) return { page: s.page, ...(s.params || {}) };
    return { page: 'home' };
  });
  const [selRec, setSelRec] = useState(null);
  const [toast, setToast] = useState(null);
  const [uploading, setUploading] = useState(false);
  // null when closed, otherwise the type to start the add sheet on.
  const [addOpen, setAddOpen] = useState(null);
  const [addVisit, setAddVisit] = useState(null);
  const [addDoctor, setAddDoctor] = useState('');
  const [justFiled, setJustFiled] = useState(null);
  // The review card: opens by itself when a document finishes reading.
  const [reviewRec, setReviewRec] = useState(null);
  const reviewRef = useRef(null);
  // Set by the review card while it has unsaved fixes: asked before Back closes it.
  const reviewGuardRef = useRef(null);
  const setReviewGuard = useCallback((guard) => { reviewGuardRef.current = guard; }, []);
  const selRecRef = useRef(null);
  const addOpenRef = useRef(null);
  const dismissFiled = useCallback(() => setJustFiled(null), []);
  // Possible-duplicate groups someone has looked at and kept. Per device: it
  // only hides a hint, and never changes a record.
  const [dismissedDupes, setDismissedDupes] = useState(() => {
    try { return JSON.parse(localStorage.getItem('mv_kept_dupes') || '[]'); } catch (e) { return []; }
  });
  const [loadError, setLoadError] = useState(false);
  const [waking, setWaking] = useState(false);
  const pollCountRef = useRef(0);
  // The profile whose records the UI is currently showing. Used to discard
  // replies from a previous member's request.
  const activeProfileRef = useRef(null);
  // A second tap on Upload while the first request is in flight must not send
  // the files again. State updates are async, so a ref is the real lock.
  const uploadLockRef = useRef(false);
  const navRef = useRef(nav);
  const recordsRef = useRef(records);
  // Records already fetched, by member. In memory for this tab only, so
  // nothing medical is ever written to storage; it exists purely so that
  // switching between family members, or coming Back to a screen, paints
  // immediately instead of showing a skeleton for a list we already have.
  const cachedRecordsRef = useRef(new Map());
  // The first records request, sent before the member list has come back.
  const earlyRef = useRef(null);
  // Records opened from outside the loaded list (a family-wide search result),
  // so the back/forward buttons can reopen them too.
  const openedRef = useRef({});
  // A record that was open when the page was reloaded, reopened once loaded.
  const pendingModalRef = useRef(window.history.state?.kind === 'modal' ? window.history.state.recordId : null);
  // Set by the open record while it has unsaved edits: asked before Back
  // (the phone's gesture included) is allowed to close it.
  const leaveGuardRef = useRef(null);
  // The history entry of the record that is open, if one is.
  const openStateRef = useRef(window.history.state?.kind === 'modal' ? window.history.state : null);
  const setLeaveGuard = useCallback((guard) => { leaveGuardRef.current = guard; }, []);

  useEffect(() => { navRef.current = nav; }, [nav]);
  useEffect(() => { recordsRef.current = records; }, [records]);
  useEffect(() => { reviewRef.current = reviewRec; }, [reviewRec]);
  useEffect(() => { selRecRef.current = selRec; }, [selRec]);
  useEffect(() => { addOpenRef.current = addOpen; }, [addOpen]);

  const showToast = useCallback((msg, type = 'success') => setToast({ msg, type }), []);

  // Navigation is backed by the real browser History API so the phone's
  // hardware/swipe back button (which knows nothing about in-app React state
  // on its own) correctly steps back through screens instead of falling
  // through to whatever was in browser history before the app loaded.
  //
  // Whatever goes in here is serialised into browser history state, so it
  // must stay small and must never carry record data.
  const navigate = useCallback((page, params = {}) => {
    setSelRec(null);
    openStateRef.current = null;
    setNav({ page, ...params });
    // Tapping the tab you are already on does not add a history step, so Back
    // never has to be pressed several times to get anywhere.
    const cur = navRef.current;
    if (TOP_PAGES.has(page) && page === cur.page) {
      window.history.replaceState(pageState(page, params), '');
    } else {
      window.history.pushState(pageState(page, params), '');
    }
    window.scrollTo(0, 0);
  }, []);

  // Remember a screen's own state (a search term, a filter) in its history
  // entry, so coming Back to it restores what you were looking at.
  const updateNavParams = useCallback((params) => {
    const cur = navRef.current;
    const { page, ...rest } = cur;
    const next = { ...rest, ...params };
    setNav({ page, ...next });
    const s = window.history.state;
    if (!s || s.kind === 'page') window.history.replaceState(pageState(page, next), '');
  }, []);

  const goBack = useCallback(() => {
    // Opened straight from a reload with nothing behind it: go Home rather
    // than leaving the app.
    if (window.history.length <= 1) { navigate('home'); return; }
    window.history.back();
  }, [navigate]);

  // Opening a record is a history step (so Back closes it). Updating the open
  // record after a save is NOT: pushing again meant Back or Escape had to be
  // pressed twice, and the first press appeared to do nothing.
  const openRecord = useCallback((record) => {
    if (!record) return;
    openedRef.current[record.id] = record;
    setSelRec(record);
    const { page, ...params } = navRef.current;
    const s = window.history.state;
    const modalState = { kind: 'modal', recordId: record.id, page, params };
    if (s && s.kind === 'modal') window.history.replaceState(modalState, '');
    else window.history.pushState(modalState, '');
    openStateRef.current = modalState;
  }, []);

  const showRecord = useCallback((record) => {
    openedRef.current[record.id] = record;
    setSelRec(record);
  }, []);

  // The review card is a history step too, so the phone's Back closes it.
  const openReview = useCallback((record) => {
    if (!record) return;
    setReviewRec(record);
    const { page, ...params } = navRef.current;
    window.history.pushState({ kind: 'review', recordId: record.id, page, params }, '');
  }, []);

  // Straight on to the next one, without a trip back to Home in between.
  const reviewNext = useCallback((record) => {
    setReviewRec(record);
    setToast(null);  // an earlier "couldn't save" is about the last one
    const { page, ...params } = navRef.current;
    window.history.replaceState({ kind: 'review', recordId: record.id, page, params }, '');
  }, []);

  const closeReview = useCallback(() => {
    if (window.history.state?.kind === 'review') window.history.back();
    else setReviewRec(null);
  }, []);

  useEffect(() => {
    const s = window.history.state;
    if (!s || !s.kind) window.history.replaceState(pageState('home'), '');
    const onPopState = (e) => {
      const state = e.state;
      if (reviewRef.current && !(state && state.kind === 'review')) {
        if (reviewGuardRef.current && !reviewGuardRef.current()) {
          // Stay on the card: put its history entry back.
          const r = reviewRef.current;
          const { page, ...params } = navRef.current;
          window.history.pushState({ kind: 'review', recordId: r.id, page, params }, '');
          return;
        }
        reviewGuardRef.current = null;
        setReviewRec(null);
      }
      if (state && state.kind === 'review') return;
      const open = openStateRef.current;
      const leavingRecord = open && !(state && state.kind === 'modal' && state.recordId === open.recordId);
      if (leavingRecord && leaveGuardRef.current) {
        if (!leaveGuardRef.current()) {
          // Stay: put the record's history entry back, so the next Back asks again.
          window.history.pushState(open, '');
          return;
        }
        leaveGuardRef.current = null;
      }
      if (!state) {
        setSelRec(null);
        openStateRef.current = null;
        setNav({ page: 'home' });
        return;
      }
      if (state.page) setNav({ page: state.page, ...(state.params || {}) });
      if (state.kind === 'modal') {
        const rec = recordsRef.current.find(r => r.id === state.recordId) || openedRef.current[state.recordId];
        setSelRec(rec || null);
        openStateRef.current = rec ? state : null;
      } else {
        setSelRec(null);
        openStateRef.current = null;
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Switching members fires a new request while the previous one may still be
  // in flight. Every reply is checked against the member selected *now*, so a
  // late response can never paint one person's records under another's name.
  const loadRecs = useCallback((pid) => {
    // The very first load may already be on its way (see the effect below).
    const early = earlyRef.current;
    earlyRef.current = null;
    const ask = () => API.get('/profiles/' + pid + '/records');
    return (early && early.pid === pid ? early.request.catch(ask) : ask())
      .then(r => {
        const sorted = [...r.data].sort((a, b) => timeOf(b.created_at) - timeOf(a.created_at));
        // Cached whichever member is selected now, so switching back to one
        // you were just looking at does not refetch before it can paint.
        cachedRecordsRef.current.set(pid, sorted);
        if (activeProfileRef.current !== pid) return [];
        // A document that was being read a moment ago and is now done: say what
        // it was filed as, so nobody has to go looking for it.
        const was = new Map(recordsRef.current.map(x => [x.id, x.status]));
        const finished = sorted.find(x => x.status === 'done' && ['processing', 'extracting'].includes(was.get(x.id)));
        // Straight to the review card, unless the person is busy with
        // something else: then it waits under "to check" on Home.
        if (finished && isUnchecked(finished) && !reviewRef.current && !selRecRef.current && !addOpenRef.current) {
          setReviewRec(finished);
          const { page, ...params } = navRef.current;
          window.history.pushState({ kind: 'review', recordId: finished.id, page, params }, '');
        } else if (finished) setJustFiled(finished.id);
        setRecords(sorted);
        setLoadError(false);
        setWaking(false);
        setLoading(false);
        if (pendingModalRef.current) {
          const rec = sorted.find(x => x.id === pendingModalRef.current);
          pendingModalRef.current = null;
          if (rec) { openedRef.current[rec.id] = rec; setSelRec(rec); }
          else { openStateRef.current = null; window.history.replaceState(pageState(navRef.current.page), ''); }
        }
        return sorted;
      })
      .catch(() => {
        if (activeProfileRef.current !== pid) return [];
        // A refresh that fails leaves what is on screen; only a first load
        // with nothing to show is an error worth a whole screen.
        if (!cachedRecordsRef.current.has(pid)) setLoadError(true);
        setLoading(false);
        return [];
      });
  }, []);

  useEffect(() => { if (!isDemo()) resumeReading(); }, []);

  const loadMembers = useCallback(() => {
    setLoading(true);
    return API.get('/profiles')
      .then(r => {
        setWaking(false);
        setLoadError(false);
        setProfiles(r.data);
        if (r.data.length > 0) {
          const saved = savedMember();
          setSel(r.data.find(p => p.id === saved) || r.data[0]);
        } else setLoading(false);
      })
      .catch(() => { setLoadError(true); setLoading(false); });
  }, []);

  // The first answer after a quiet spell can be slow. Say so, instead of
  // letting it look like the app is broken.
  useEffect(() => {
    setServerWakingHandler(() => setWaking(true));
    setServerAwakeHandler(() => setWaking(false));
    return () => { setServerWakingHandler(() => {}); setServerAwakeHandler(() => {}); };
  }, []);

  useEffect(() => {
    // Whoever was on screen last time is almost certainly who will be shown
    // now, so their records are asked for at the same time as the list of
    // members instead of after it. The server checks they are yours, and the
    // answer is only used if that member is the one that gets selected.
    const saved = savedMember();
    if (saved && (isDemo() || !saved.startsWith('demo-'))) {
      const request = API.get('/profiles/' + saved + '/records');
      request.catch(() => {});  // handled where it is used, if it is used
      earlyRef.current = { pid: saved, request };
    }
    loadMembers();
  }, [loadMembers]);

  useEffect(() => {
    if (!sel) {
      activeProfileRef.current = null;
      setRecords([]);
      setLoading(false);
      return;
    }
    try { localStorage.setItem('mv_member', sel.id); } catch (e) { /* storage unavailable */ }
    activeProfileRef.current = sel.id;
    setLoadError(false);

    // Switching members used to blank the screen and show the skeleton again
    // every time, even when going straight back to someone whose records were
    // already loaded. Anything already fetched is painted at once and then
    // quietly refreshed; only a member we have never loaded gets the skeleton.
    // The cache is in memory for this tab only: medical records are never
    // written to disk.
    const known = cachedRecordsRef.current.get(sel.id);
    setRecords(known || []);  // never leave the previous member's records on screen
    setLoading(!known);
    loadRecs(sel.id);
  }, [sel, loadRecs]);

  // Coming back to the app after a while (the phone was locked, or another
  // family member added something on theirs): bring it up to date quietly.
  useEffect(() => {
    let leftAt = 0;
    const onChange = () => {
      if (document.hidden) { leftAt = Date.now(); return; }
      if (leftAt && Date.now() - leftAt > STALE_AFTER && activeProfileRef.current && !isDemo()) loadRecs(activeProfileRef.current);
    };
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, [loadRecs]);

  // Reset the polling budget whenever the member changes or a new upload starts.
  useEffect(() => { pollCountRef.current = 0; }, [sel]);

  const hasPending = records.some(isPending);

  // While a document is being read, poll the narrow status endpoint and fetch
  // the full list only when a status actually changed. The full list signs a
  // URL for every page of every record; doing that every four seconds was most
  // of the app's request volume during an upload.
  useEffect(() => {
    if (!hasPending || !sel || pollCountRef.current >= POLL_LIMIT) return undefined;
    const pid = sel.id;
    const timer = setInterval(() => {
      if (document.hidden) return;  // a backgrounded tab does not need live status
      pollCountRef.current += 1;
      if (pollCountRef.current >= POLL_LIMIT) clearInterval(timer);
      API.get('/profiles/' + pid + '/records/status')
        .then(r => {
          if (activeProfileRef.current !== pid) return;
          const known = new Map(recordsRef.current.map(x => [x.id, x.status]));
          const changed = r.data.length !== known.size || r.data.some(x => known.get(x.id) !== x.status);
          if (changed) loadRecs(pid);
        })
        .catch(() => { /* the next tick tries again */ });
    }, POLL);
    return () => clearInterval(timer);
  }, [hasPending, sel, loadRecs]);

  const { docGroups, docNameMap, sortedDocs } = useMemo(() => buildDocGroups(records), [records]);
  const visits = useMemo(() => recentVisits(records, Infinity), [records]);

  // Home, unless the screen is about the person: Profile then shows the new one.
  const handleSelChange = useCallback((profile, stay = false) => {
    setSel(profile);
    if (!stay) navigate('home');
  }, [navigate]);

  const addProfile = useCallback((profile) => {
    setProfiles(prev => [...prev, profile]);
    handleSelChange(profile);
  }, [handleSelChange]);

  const updateProfile = useCallback((id, updated) => {
    setProfiles(prev => prev.map(p => p.id === id ? updated : p));
    setSel(prev => (prev && prev.id === id) ? updated : prev);
  }, []);

  const removeProfile = useCallback((id) => {
    cachedRecordsRef.current.delete(id);
    setProfiles(prev => {
      const next = prev.filter(p => p.id !== id);
      setSel(curSel => {
        if (!curSel || curSel.id !== id) return curSel;
        return next[0] || null;
      });
      return next;
    });
  }, []);

  // Opened plain from the + button, or from inside a document with the visit
  // it belongs to, so a bill added a day later still lands beside the
  // prescription it goes with.
  // From a doctor's page only the doctor is known; the server picks the visit
  // by the date on the document.
  const showUpload = useCallback((type, visit, doctorName = '') => {
    setAddVisit(visit && visit.doctorName ? visit : null);
    setAddDoctor(doctorName);
    // 'auto' means the reader decides what kind of document it is.
    setAddOpen(typeof type === 'string' && type ? type : 'auto');
  }, []);

  const acceptFiles = useCallback((picked, existing = []) => {
    const { accepted, rejected } = validateFiles(picked, existing);
    if (rejected.length) showToast(describeRejections(rejected), 'error');
    return accepted;
  }, [showToast]);

  const keepDuplicates = useCallback((groupId) => {
    setDismissedDupes(prev => {
      const next = [...new Set([...prev, groupId])];
      try { localStorage.setItem('mv_kept_dupes', JSON.stringify(next)); } catch (e) { /* storage unavailable */ }
      return next;
    });
  }, []);

  // One request carries the files AND what the person told us about them.
  // These used to be sent in a second request after the upload, which the
  // background reader could overwrite, and which was lost if it failed.
  const sendUpload = useCallback(async (files, details, onProgress, profileId = sel?.id) => {
    const res = await postFiles('/upload/' + profileId, files, details, onProgress);
    startReading(res.data);
    pollCountRef.current = 0;
    if (profileId !== sel?.id) return res.data;  // saved to someone else's file
    const list = await loadRecs(profileId);
    if (res.data.duplicate) {
      const existing = list.find(r => r.id === res.data.record_id);
      showToast('This document is already saved, so nothing new was added.');
      if (existing) openRecord(existing);
    }
    return res.data;
  }, [sel, loadRecs, showToast, openRecord]);

  // The add sheet. Resolves true when the sheet can close, false to keep it
  // open (with its pages) after a failure. The ref is the double-tap lock:
  // state updates are async, so a second tap could otherwise send it twice.
  const submitUpload = useCallback(async ({ profileId, files, details, onProgress, visit }) => {
    if (uploadLockRef.current) return false;
    uploadLockRef.current = true;
    try {
      const data = await sendUpload(files, details, onProgress, profileId);
      setAddOpen(null);
      if (profileId !== sel?.id) {
        const who = profiles.find(p => p.id === profileId)?.name || 'their';
        showToast(data.duplicate ? 'Already in ' + who + '’s file.' : 'Saved to ' + who + '’s file. Reading it now.');
      } else if (!data.duplicate) {
        showToast(visit
          ? 'Added to the visit with ' + drN(visit.doctorName) + '. Reading it now'
          : files.length > 1 && !details.one_document ? 'Saved. Reading and sorting them now' : 'Saved. Reading the details now');
      }
      return true;
    } catch (e) {
      showToast(uploadErrorMessage(e), 'error');
      if (!e?.response && sel) loadRecs(sel.id);
      return false;
    } finally {
      uploadLockRef.current = false;
    }
  }, [sendUpload, sel, profiles, showToast, loadRecs]);

  // A bill with no paper: the amount, and where it was, typed in.
  const submitBill = useCallback(async ({ profileId, bill, visit }) => {
    if (uploadLockRef.current) return false;
    uploadLockRef.current = true;
    try {
      await API.post('/profiles/' + profileId + '/bills', { ...bill, visit_id: visit?.visitId || null });
      setAddOpen(null);
      if (profileId === sel?.id) await loadRecs(profileId);
      showToast(visit ? 'Bill added to the visit with ' + drN(visit.doctorName) : 'Bill saved');
      return true;
    } catch (e) {
      const detail = e?.response?.data?.detail;
      showToast(typeof detail === 'string' ? detail : 'Couldn’t save the bill. Try again.', 'error');
      return false;
    } finally { uploadLockRef.current = false; }
  }, [sel, loadRecs, showToast]);

  // Attach documents to an EXISTING record (as extra pages of the same visit)
  // rather than creating a second record. This is what stops a visit from
  // accumulating duplicate records, and keeps one clean copy of the content
  // for search / "Ask Your Records".
  const attachDocuments = useCallback(async (recordId, files) => {
    if (!files.length || !sel || uploadLockRef.current) return;
    const accepted = acceptFiles(files);
    if (!accepted.length) return;
    uploadLockRef.current = true;
    setUploading(true);
    try {
      const res = await postFiles('/profiles/' + sel.id + '/records/' + recordId + '/pages', accepted);
      startReading(res.data);
      pollCountRef.current = 0;
      await loadRecs(sel.id);
      showToast(res.data.duplicate ? 'Those pages are already saved.' : 'Added to this record. Reading the new page…');
    } catch (e) {
      showToast(uploadErrorMessage(e), 'error');
    } finally {
      uploadLockRef.current = false;
      setUploading(false);
    }
  }, [sel, loadRecs, showToast, acceptFiles]);

  // Read a failed document again from its original file. The server only
  // starts one job however many times this is pressed.
  const retryRecord = useCallback(async (record) => {
    const pid = record.profile_id || sel?.id;
    try {
      const res = await API.post('/profiles/' + pid + '/records/' + record.id + '/retry');
      startReading(res.data);
      setRecords(prev => prev.map(x => x.id === record.id ? { ...x, status: res.data.status } : x));
      pollCountRef.current = 0;
      showToast('Reading it again…');
      return true;
    } catch (e) {
      const detail = e?.response?.data?.detail;
      showToast(detail || 'Couldn’t start reading it again. Please try again.', 'error');
      if (pid === sel?.id) loadRecs(pid);
      return false;
    }
  }, [sel, showToast, loadRecs]);

  const deleteAccount = useCallback(async () => {
    await API.delete('/auth/account');
    clearSession();
    onLogout();
  }, [onLogout]);

  // The open record follows the live list, so a document finishing in the
  // background, or a save, shows up in the open view without reopening it.
  const liveRec = selRec ? (records.find(r => r.id === selRec.id) || selRec) : null;

  const refreshRecords = useCallback(() => (sel ? loadRecs(sel.id) : loadMembers()), [sel, loadRecs, loadMembers]);

  // Back online: carry on without being asked.
  useEffect(() => {
    if (!loadError) return undefined;
    window.addEventListener('online', refreshRecords);
    return () => window.removeEventListener('online', refreshRecords);
  }, [loadError, refreshRecords]);

  // Every screen reads this through context, so a new object on every render
  // re-rendered the whole app whenever anything at all changed: typing in the
  // search box re-rendered the record list, the nav and the modal. Memoised,
  // only the screens whose data actually changed re-render.
  const ctx = useMemo(() => ({
    profiles,
    sel,
    setSel: handleSelChange,
    addProfile,
    updateProfile,
    removeProfile,
    deleteAccount,
    records,
    setRecords,
    loading,
    loadError,
    waking,
    refreshRecords,
    docGroups,
    docNameMap,
    sortedDocs,
    nav,
    navigate,
    updateNavParams,
    goBack,
    openRecord, openReview, reviewNext, setReviewGuard,
    showRecord,
    retryRecord,
    setLeaveGuard,
    showToast,
    showUpload, justFiled, dismissFiled,
    dismissedDupes,
    keepDuplicates,
    attachDocuments,
    uploading,
    onLogout,
  }), [
    profiles, sel, handleSelChange, addProfile, updateProfile, removeProfile, deleteAccount,
    records, loading, loadError, waking, refreshRecords, docGroups, docNameMap, sortedDocs,
    nav, navigate, updateNavParams, goBack, openRecord, openReview, reviewNext, setReviewGuard, showRecord, retryRecord, setLeaveGuard,
    showToast, showUpload, justFiled, dismissFiled, dismissedDupes, keepDuplicates, attachDocuments,
    uploading, onLogout,
  ]);

  usePrefetchedScreens();

  const desktop = useDesktop();
  const [slim, setSlim] = useState(savedSlim);
  const toggleSidebar = () => {
    try { localStorage.setItem('mv_sidebar', slim ? 'wide' : 'slim'); } catch (e) { /* storage unavailable */ }
    setSlim(!slim);
  };

  const renderPage = () => {
    // No screen may say "nothing here yet" before that is known. To someone with
    // years of records it reads as everything being gone. Signing out must
    // always be possible, so Profile is left alone once there is someone to show.
    if (!sel || nav.page !== 'profile') {
      if (loading) return <LoadingPage />;
      if (loadError && !records.length) return <CannotLoad onRetry={refreshRecords} />;
    }
    switch (nav.page) {
      case 'home': return <Dashboard />;
      case 'search': return <SearchPage key={sel?.id} />;
      case 'doctors': return <DoctorsPage />;
      case 'doctor-detail': return <DoctorDetailPage />;
      case 'visit-detail': return <VisitDetailPage />;
      case 'journey': return <HealthJourneyScreen />;
      case 'review': return <ReviewPage />;
      case 'summary': return <SummaryPage />;
      case 'labs': return <LabsPage key={sel?.id} />;
      // Old links and history entries still say 'family'. It is part of Profile now.
      case 'family': return <ProfilePage />;
      case 'profile': return <ProfilePage />;
      default: return <Dashboard />;
    }
  };

  return (
    <AppContext.Provider value={ctx}>
      <div className={'app' + (desktop ? ' has-side' + (slim ? ' side-slim' : '') : '')}>
        <a className="skip-link" href="#main">Skip to content</a>
        {desktop ? <Sidebar slim={slim} onToggle={toggleSidebar} /> : <TopBar />}
        {isDemo() && (
          <div className="demo-banner" role="status">Demo with a sample family. Nothing here is real, and nothing is saved.</div>
        )}
        {waking && (
          <div className="waking-banner" role="status">
            <span className="spinner spinner-sm" />
            Still connecting. This is slower than usual.
          </div>
        )}
        <main className="page" id="main" tabIndex={-1}>
          <Suspense fallback={Loading}>{renderPage()}</Suspense>
        </main>
        {!desktop && <BottomNav />}

        {addOpen && sel && (
          <Suspense fallback={Loading}>
          <AddSheet
            profiles={profiles}
            defaultProfileId={sel.id}
            typeHint={addOpen === 'auto' ? '' : addOpen}
            visits={visits}
            visitsProfileId={sel.id}
            initialVisit={addVisit}
            doctorName={addDoctor}
            onTypeBill={submitBill}
            onSubmit={submitUpload}
            onClose={() => setAddOpen(null)}
            onReject={(msg) => showToast(msg, 'error')}
          />
          </Suspense>
        )}

        {liveRec && (
          <Suspense fallback={Loading}>
            <RecordModal record={liveRec} onClose={goBack} />
          </Suspense>
        )}

        {reviewRec && (
          <Suspense fallback={Loading}>
            <ReviewCard key={reviewRec.id} record={records.find(r => r.id === reviewRec.id) || reviewRec} onClose={closeReview} />
          </Suspense>
        )}

        {toast && <Toast msg={toast.msg} type={toast.type} onDone={() => setToast(null)} />}
      </div>
    </AppContext.Provider>
  );
}

export default function App() {
  // hasSession(), not "is there a token": an access token that expired while
  // the tab was closed is still a live session if its refresh token is good.
  // Rendering the app on the token alone meant a reload after an hour showed
  // the dashboard, fired a request, took a 401 and threw you back to sign-in.
  const [loggedIn, setLoggedIn] = useState(() => {
    // A real session wins over a ?demo link, so your own records are never hidden.
    if (!hasSession() && demoAskedForByLink()) {
      setDemo(true);
      // Drop ?demo from the address and start on Home, as "Try the demo" does.
      window.history.replaceState(pageState('home'), '', window.location.pathname);
    }
    return hasSession() || isDemo();
  });
  const [expired, setExpired] = useState(false);
  useVisibleViewport();

  // Reached only when the refresh token was refused as well, i.e. the session
  // really is over: expired, revoked, or signed out on another device. A plain
  // expired access token never gets here, it is renewed in the background.
  useEffect(() => {
    setSessionExpiredHandler(() => { setExpired(true); setLoggedIn(false); });
    return () => setSessionExpiredHandler(() => {});
  }, []);

  if (loggedIn) return <MainApp onLogout={() => setLoggedIn(false)} />;

  return (
    <AuthScreen
      notice={expired ? 'Your session ended. Please sign in again. Your records are safe.' : ''}
      onLogin={() => { setExpired(false); setLoggedIn(true); }}
      onDemo={() => {
        // Always open on Home: signing out from Profile left the history on
        // Profile, and the demo used to start there.
        window.history.replaceState(pageState('home'), '');
        setDemo(true); setExpired(false); setLoggedIn(true);
      }}
    />
  );
}
