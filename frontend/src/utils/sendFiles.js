import axios from 'axios';
import API from '../api';

// Uploads can be several large photos on mobile data, hence the long timeout.
const UPLOAD_TIMEOUT = 180000;

// The server's host refuses a request bigger than 4.5 MB. Anything close to
// that goes from the phone straight to storage instead, and the server is only
// told what arrived.
export const DIRECT_ABOVE_BYTES = 4 * 1024 * 1024;

const form = (key, values, details) => {
  const fd = new FormData();
  values.forEach(v => fd.append(key, v));
  Object.entries(details).forEach(([k, v]) => { if (v) fd.append(k, v); });
  return fd;
};

const post = (url, body, onUploadProgress) =>
  API.post(url, body, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: UPLOAD_TIMEOUT, onUploadProgress });

/** Send each file to its own storage URL. Returns where they were put. */
async function sendToStorage(files, onUploadProgress) {
  const { data } = await API.post('/uploads/slots', { content_types: files.map(f => f.type) });
  const total = files.reduce((sum, f) => sum + f.size, 0);
  const sent = files.map(() => 0);
  await Promise.all(files.map((file, i) => axios.put(data.slots[i].url, file, {
    headers: { 'Content-Type': file.type },
    timeout: UPLOAD_TIMEOUT,
    onUploadProgress: (e) => {
      sent[i] = Math.min(e.loaded, file.size);
      onUploadProgress?.({ loaded: sent.reduce((a, b) => a + b, 0), total });
    },
  })));
  return data.slots.map(s => s.path);
}

/** Files plus any non-empty details, as one request to the server. */
export async function postFiles(url, files, details = {}, onUploadProgress) {
  if (files.reduce((sum, f) => sum + f.size, 0) > DIRECT_ABOVE_BYTES) {
    let paths = null;
    try {
      paths = await sendToStorage(files, onUploadProgress);
    } catch (e) {
      // Nothing has been saved yet, so sending them the ordinary way is safe.
    }
    if (paths) return post(url, form('waiting', paths, details));
  }
  return post(url, form('files', files, details), onUploadProgress);
}

/**
 * Some hosts can only read a document while a request is open. They answer an
 * upload with a token for one. Nobody waits for it: the usual polling shows
 * the result, and a document never asked for can be read again by hand.
 */
export const startReading = (data) => {
  if (data?.read_token) ask(data.read_token);
};

// Tokens asked with and not answered yet, so that refreshing the page straight
// after adding a document does not leave it unread. Each works once and only
// for the person signed in, so asking twice does nothing.
const KEY = 'mv_reading';
const TOKEN_LIFE = 10 * 60 * 1000;
const waiting = () => {
  try { return JSON.parse(sessionStorage.getItem(KEY) || '[]').filter(w => Date.now() - w.at < TOKEN_LIFE); } catch (e) { return []; }
};
const keep = (list) => { try { sessionStorage.setItem(KEY, JSON.stringify(list)); } catch (e) { /* storage unavailable */ } };

function ask(token) {
  keep([...waiting().filter(w => w.token !== token), { token, at: Date.now() }]);
  const answered = () => keep(waiting().filter(w => w.token !== token));
  // No answer (the page closed, the connection dropped) leaves it to be asked again.
  API.post('/read', { token }, { timeout: 300000 }).then(answered).catch(e => { if (e?.response) answered(); });
}

/** After a reload: ask again for anything that was not answered. */
export const resumeReading = () => waiting().forEach(w => ask(w.token));
