/**
 * The desktop sidebar, driven through the whole app on the demo family: it is
 * the only navigation on a laptop, and never appears on a phone or tablet.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import App from '../../App';
import { setDemo } from '../../demo';

// A window of this width and pointer, that can be resized afterwards.
function setWindow(desktop) {
  const mq = { matches: desktop, listeners: new Set() };
  mq.addEventListener = (_, fn) => mq.listeners.add(fn);
  mq.removeEventListener = (_, fn) => mq.listeners.delete(fn);
  window.matchMedia = (q) => (/960px/.test(q) ? mq : { matches: false, addEventListener() {}, removeEventListener() {} });
  return (next) => act(() => { mq.matches = next; mq.listeners.forEach(fn => fn()); });
}

const openDemo = async () => {
  window.history.replaceState(null, '', '/?demo');
  const view = render(<App />);
  await screen.findByRole('heading', { name: /, Asha$/ });
  return view;
};

const bar = () => screen.getByRole('navigation', { name: /main/i });
const who = () => screen.getByRole('button', { name: /switch family member/i });

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { setDemo(false); delete window.matchMedia; });

test('a laptop gets the sidebar and neither of the phone bars', async () => {
  setWindow(true);
  const { container } = await openDemo();
  expect(container.querySelector('.side')).toBeInTheDocument();
  expect(container.querySelector('.band')).toBeNull();
  expect(container.querySelector('.tabbar')).toBeNull();
  expect(within(bar()).getByRole('button', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
});

test('a phone or tablet keeps its bars, and has no sidebar', async () => {
  setWindow(false);
  const { container } = await openDemo();
  expect(container.querySelector('.side')).toBeNull();
  expect(container.querySelector('.band')).toBeInTheDocument();
  expect(container.querySelector('.tabbar')).toBeInTheDocument();
});

test('every item opens its page and is the one marked', async () => {
  setWindow(true);
  await openDemo();
  const go = (name) => fireEvent.click(within(bar()).getByRole('button', { name }));
  const marked = () => bar().querySelectorAll('[aria-current="page"]');

  go('Visits');
  expect(await screen.findByRole('heading', { name: 'Visits' })).toBeInTheDocument();
  go('For doctor');
  expect(await screen.findByRole('heading', { name: /taking now/i })).toBeInTheDocument();
  go(/search/i);
  expect(await screen.findByPlaceholderText(/doctor, medicine, hospital/i)).toBeInTheDocument();
  expect(marked()).toHaveLength(1);
  expect(marked()[0]).toHaveTextContent('Search');

  fireEvent.click(screen.getByRole('button', { name: /add a document to the records/i }));
  expect(await screen.findByRole('dialog')).toBeInTheDocument();
});

test('the menu switches the person, opens the account, and closes with Escape', async () => {
  setWindow(true);
  await openDemo();

  fireEvent.click(who());
  expect(who()).toHaveAttribute('aria-expanded', 'true');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(who()).toHaveAttribute('aria-expanded', 'false');
  expect(who()).toHaveFocus();

  fireEvent.click(who());
  fireEvent.click(screen.getByRole('button', { name: /switch to ravi/i }));
  expect(await screen.findByRole('heading', { name: /, Ravi$/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /family and account/i })).toBeNull();

  fireEvent.click(who());
  fireEvent.click(screen.getByRole('button', { name: /family and account/i }));
  expect(await screen.findByRole('button', { name: /sign out/i })).toBeInTheDocument();
});

test('a folded sidebar stays folded after a reload', async () => {
  setWindow(true);
  const { container, unmount } = await openDemo();
  fireEvent.click(screen.getByRole('button', { name: /close the sidebar/i }));
  expect(container.querySelector('.app')).toHaveClass('side-slim');
  unmount();

  const again = render(<App />);
  await screen.findByRole('heading', { name: /, Asha$/ });
  expect(again.container.querySelector('.app')).toHaveClass('side-slim');
  // Folded to icons, the names are still there to be read out.
  expect(within(bar()).getByRole('button', { name: 'Visits' })).toBeInTheDocument();
});

test('making the window narrow swaps to the phone bars on the same page', async () => {
  const resize = setWindow(true);
  const { container } = await openDemo();
  fireEvent.click(within(bar()).getByRole('button', { name: 'Visits' }));
  await screen.findByRole('heading', { name: 'Visits' });
  resize(false);
  expect(container.querySelector('.side')).toBeNull();
  expect(container.querySelector('.tabbar')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Visits' })).toBeInTheDocument();
});
