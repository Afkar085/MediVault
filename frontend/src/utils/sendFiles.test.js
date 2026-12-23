import axios from 'axios';
import API from '../api';
import { DIRECT_ABOVE_BYTES, postFiles, startReading, resumeReading } from './sendFiles';

jest.mock('axios', () => ({ __esModule: true, default: { put: jest.fn() } }));
jest.mock('../api', () => ({ __esModule: true, default: { post: jest.fn() } }));

const file = (name, size) => {
  const f = new File(['x'], name, { type: 'image/jpeg' });
  Object.defineProperty(f, 'size', { value: size });
  return f;
};

beforeEach(() => { jest.resetAllMocks(); API.post.mockResolvedValue({ data: { record_id: 'r' } }); });

test('small files go through the server in one request', async () => {
  await postFiles('/upload/p', [file('a.jpg', 1000)], { doctor_name: 'Dr A', document_date: '' });
  expect(axios.put).not.toHaveBeenCalled();
  const [url, body] = API.post.mock.calls[0];
  expect(url).toBe('/upload/p');
  expect(body.getAll('files')).toHaveLength(1);
  expect(body.get('doctor_name')).toBe('Dr A');
  expect(body.has('document_date')).toBe(false);
});

test('large files go straight to storage and the server is told where they are', async () => {
  API.post.mockImplementation((url) => Promise.resolve({
    data: url === '/uploads/slots'
      ? { slots: [{ path: 'u/incoming/1.jpg', url: 'https://s/1' }, { path: 'u/incoming/2.jpg', url: 'https://s/2' }] }
      : { record_id: 'r' },
  }));
  axios.put.mockResolvedValue({});
  const res = await postFiles('/upload/p', [file('a.jpg', DIRECT_ABOVE_BYTES), file('b.jpg', 10)], { doctor_name: 'Dr A' });
  expect(axios.put.mock.calls.map(c => c[0])).toEqual(['https://s/1', 'https://s/2']);
  const body = API.post.mock.calls[1][1];
  expect(body.getAll('waiting')).toEqual(['u/incoming/1.jpg', 'u/incoming/2.jpg']);
  expect(body.has('files')).toBe(false);
  expect(body.get('doctor_name')).toBe('Dr A');
  expect(res.data.record_id).toBe('r');
});

test('if storage cannot be reached the files are sent the ordinary way', async () => {
  API.post.mockImplementation((url) => (url === '/uploads/slots'
    ? Promise.reject(new Error('404')) : Promise.resolve({ data: { record_id: 'r' } })));
  await postFiles('/upload/p', [file('a.jpg', DIRECT_ABOVE_BYTES + 1)]);
  expect(API.post.mock.calls[1][1].getAll('files')).toHaveLength(1);
});

test('a document is only asked to be read when the server says so', () => {
  startReading({ record_id: 'r', read_token: null });
  expect(API.post).not.toHaveBeenCalled();
  startReading({ record_id: 'r', read_token: 't' });
  expect(API.post).toHaveBeenCalledWith('/read', { token: 't' }, expect.anything());
});

test('a document whose page was closed is asked for again after a reload, once', async () => {
  sessionStorage.clear();
  API.post.mockRejectedValue(new Error('page closed'));
  startReading({ read_token: 'tok' });
  await new Promise(r => setTimeout(r, 0));
  API.post.mockClear();
  API.post.mockResolvedValue({ data: { started: true } });
  resumeReading();
  expect(API.post).toHaveBeenCalledWith('/read', { token: 'tok' }, expect.anything());
  await new Promise(r => setTimeout(r, 0));
  API.post.mockClear();
  resumeReading();
  expect(API.post).not.toHaveBeenCalled();
});
