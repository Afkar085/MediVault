import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '../../App';
import API from '../../api';
import { buildDocGroups, drN, groupByVisit, looseDrKey, nearbyVisits, visitOf } from '../../utils/format';

jest.mock('../../api', () => ({
  __esModule: true,
  setSessionExpiredHandler: jest.fn(), setServerWakingHandler: jest.fn(), setServerAwakeHandler: jest.fn(),
  wakeServer: jest.fn(), PATIENT_TIMEOUT: 1,
  default: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() },
}));

const VISIT = { id: 'v1', doctor_name: 'Dr. Shreya', visit_date: '2026-11-07', hospital_name: 'TMA Pai Hospital' };
const OTHER = { id: 'v2', doctor_name: 'Dr. Kabir', visit_date: '2026-10-20', hospital_name: null };
const rec = (id, fields) => ({ id, profile_id: 'p1', status: 'done', medicines: [], files: [], created_at: fields.document_date + 'T10:00:00Z', visit_id: fields.visit?.id || null, visit: null, checked_at: 'x', ...fields });
const RX = rec('rx', { document_category: 'prescription', doctor_name: 'DR. SHREYA', document_date: '2026-11-07', visit: VISIT, diagnosis: 'Ear block', medicines: [{ id: 'm', name: 'Azee 500', frequency: '1-0-0' }] });
const BILL = rec('bill', { document_category: 'bill', doctor_name: null, bill_title: 'Radha Medicals', bill_amount: 1300, document_date: '2026-11-08' });
const OLD = rec('old', { document_category: 'prescription', doctor_name: 'Kabir', document_date: '2026-10-20', visit: OTHER });

beforeEach(() => { jest.clearAllMocks(); localStorage.setItem('token', 't'); window.history.replaceState(null, '', '/'); });
afterEach(() => localStorage.clear());

const start = async (records) => {
  API.get.mockImplementation((url) => Promise.resolve({ data: url === '/profiles' ? [{ id: 'p1', name: 'Alice', relationship: 'Self' }]
    : url.endsWith('/records') ? records : url.endsWith('/history') ? [] : records.find(r => url.endsWith(r.id)) || {} }));
  render(<App />);
  await act(async () => { await Promise.resolve(); });
};

test('a bill from the next day with no doctor sits in the visit and keeps its own date', () => {
  const bill = { ...BILL, visit: VISIT, visit_id: 'v1' };
  const [entry, second] = groupByVisit([OLD, bill, RX]);
  expect(entry.records.map(r => r.id)).toEqual(['rx', 'bill']);
  expect(entry.date).toBe('2026-11-07');
  expect(second.records.map(r => r.id)).toEqual(['old']);
  expect(bill.document_date).toBe('2026-11-08');
});

test('a document taken out of its visit stays out, even though it names the doctor', () => {
  expect(visitOf({ ...RX, visit: null })).toBeNull();
});

test('the likely visits are the ones nearest in time', () => {
  expect(nearbyVisits([OLD, RX], BILL).map(v => v.id)).toEqual(['v1', 'v2']);
});

test('an unfiled bill asks which visit it is from, and one tap files it', async () => {
  API.put.mockResolvedValue({ data: { ...BILL, visit: VISIT, visit_id: 'v1' } });
  await start([RX, BILL, OLD]);
  fireEvent.click(await screen.findByRole('button', { name: /^bill, radha medicals/i }));
  const ask = await screen.findByRole('region', { name: /which visit/i });
  fireEvent.click(within(ask).getByRole('button', { name: /shreya/i }));
  await waitFor(() => expect(API.put).toHaveBeenCalledWith('/profiles/p1/records/bill/visit', { visit_id: 'v1' }));
  expect(await screen.findByRole('region', { name: /this visit/i })).toHaveTextContent(/Dr\. Shreya/);
});

test('the visit page shows everything from the visit at once, with no tabs', async () => {
  await start([RX, { ...BILL, visit: VISIT, visit_id: 'v1' }, OLD]);
  fireEvent.click(await screen.findByRole('button', { name: /visit to dr\. shreya/i }));
  expect((await screen.findAllByText('Ear block')).length).toBeGreaterThan(0);
  expect(screen.getByText('Azee 500')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Prescription' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Bill' })).toBeInTheDocument();
  expect(screen.getByText('₹1,300')).toBeInTheDocument();
  expect(screen.queryAllByRole('tab')).toHaveLength(0);
  expect(screen.getByRole('switch', { name: /radha medicals/i })).toBeInTheDocument();
  // What is not here yet is offered in its place.
  expect(screen.getByRole('button', { name: /add a report/i })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /add the prescription/i })).toBeNull();
});

test('coming back to the app after a while refreshes quietly, and a failure keeps the screen', async () => {
  await start([RX]);
  await screen.findByRole('button', { name: /visit to dr\. shreya/i });
  const loads = () => API.get.mock.calls.filter(([u]) => u === '/profiles/p1/records').length;
  const before = loads();
  API.get.mockRejectedValue(new Error('offline'));
  const now = jest.spyOn(Date, 'now');
  const at = 1e12;
  const show = (hidden, t) => { now.mockReturnValue(t); Object.defineProperty(document, 'hidden', { value: hidden, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); };
  await act(async () => { show(true, at); show(false, at + 5000); });
  expect(loads()).toBe(before);
  await act(async () => { show(true, at); show(false, at + 120000); });
  expect(loads()).toBe(before + 1);
  now.mockRestore();
  expect(screen.getByRole('button', { name: /visit to dr\. shreya/i })).toBeInTheDocument();
  expect(screen.queryByText(/couldn't load/i)).toBeNull();
});

test('a bill with no paper is typed straight into the visit', async () => {
  API.post.mockResolvedValue({ data: {} });
  await start([RX]);
  fireEvent.click(await screen.findByRole('button', { name: /visit to dr\. shreya/i }));
  fireEvent.click(await screen.findByRole('button', { name: /add a bill, from/i }));
  fireEvent.click(await screen.findByRole('button', { name: /type a bill amount/i }));
  expect(screen.getByRole('button', { name: 'Save bill' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '340.5' } });
  fireEvent.change(screen.getByLabelText(/shop or hospital/i), { target: { value: ' Corner Medicals ' } });
  fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-01' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save bill' })); });
  expect(API.post).toHaveBeenCalledWith('/profiles/p1/bills', { bill_amount: 340.5, hospital_name: 'Corner Medicals', document_date: '2026-12-01', visit_id: 'v1' });
  expect(await screen.findByText(/bill added to the visit with dr\. shreya/i)).toBeInTheDocument();
});

test('two readings of one name are one doctor, and correcting it changes both', async () => {
  API.put.mockResolvedValue({ data: { changed: 2 } });
  await start([RX, { ...OLD, doctor_name: 'Dr. Shrreya', visit: { ...OTHER, doctor_name: 'Dr. Shrreya' } }]);
  fireEvent.click(await screen.findByRole('button', { name: '1 doctor' }));
  fireEvent.click(await screen.findByRole('button', { name: /visits with dr\. shreya/i }));
  fireEvent.click(await screen.findByRole('button', { name: /correct the doctor/i }));
  expect(screen.getByText(/2 visits · 2 documents · last/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/name on every document/i), { target: { value: 'Dr. Shreya Rao' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
  const [url, body] = API.put.mock.calls[0];
  expect(url).toBe('/profiles/p1/doctors');
  expect(body.to).toBe('Dr. Shreya Rao');
  expect(body.names.sort()).toEqual(['DR. SHREYA', 'Dr. Shreya', 'Dr. Shrreya'].sort());
});

test('a shop is never listed as a doctor, and names do not shout', () => {
  const shop = { ...RX, id: 's', doctor_name: 'Radha medical', visit: null, visit_id: null };
  const { sortedDocs } = buildDocGroups([shop, RX]);
  expect(sortedDocs).toEqual(['shreya', 'unassigned']);
  expect(drN('Radha medical')).toBe('Radha medical');
  expect(drN('DR. ANUSHA S SHETTY')).toBe('Dr. Anusha S Shetty');
  expect(drN('M.O. Pavakumar')).toBe('Dr. M.O. Pavakumar');
  expect(looseDrKey('Dr. ANUSHA S HETTY')).toBe(looseDrKey('Anusha S. Shetty'));
  expect(looseDrKey('Ramesh Kumar')).not.toBe(looseDrKey('Rakesh Kumar'));
  expect(looseDrKey('Dr. अनीता राव')).not.toBe('');
});
