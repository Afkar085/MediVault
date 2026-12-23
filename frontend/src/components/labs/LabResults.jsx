import { useState } from 'react';
import Icon from '../common/Icon';
import { rangeStatus, rangeText, STATUS_WORD } from '../../utils/labs';

const blank = { name: '', text: '', unit: '', low: null, high: null };
const toNumber = (v) => { const s = String(v ?? '').replace(/,/g, '').trim(); return s === '' || Number.isNaN(Number(s)) ? null : Number(s); };

// The same rule as the server: one plain number, or it is words.
const valueOf = (text) => {
  const m = String(text).replace(/(\d),(?=\d)/g, '$1').trim().match(/^(\d+(?:\.\d+)?)\s*(?:[HL*]|high|low)?$/i);
  return m ? Number(m[1]) : null;
};

export const labPayload = (rows) => rows.filter(r => r.name.trim() && String(r.text).trim())
  .map(r => ({ name: r.name.trim(), text: String(r.text).trim(), unit: r.unit?.trim() || null, low: r.low ?? null, high: r.high ?? null }));

/** The lines of one report. With onChange, each is tap to fix. */
export default function LabResults({ results, onChange, onEditing }) {
  const [editing, setEditingRow] = useState(null);
  const setEditing = (i) => { setEditingRow(i); onEditing?.(i !== null); };
  const [draft, setDraft] = useState(blank);
  const start = (i) => { setDraft({ ...blank, ...results[i], unit: results[i]?.unit || '' }); setEditing(i); };
  const done = () => {
    const row = { ...draft, low: toNumber(draft.low), high: toNumber(draft.high) };
    row.value = valueOf(row.text);
    const next = [...results];
    if (row.name.trim() && String(row.text).trim()) next[editing] = row; else next.splice(editing, 1);
    onChange(next); setEditing(null);
  };
  const remove = () => { onChange(results.filter((_, i) => i !== editing)); setEditing(null); };
  const field = (key, label, props) => (
    <label className="field"><span className="field-lbl">{label}</span>
      <input className="field-inp" value={draft[key] ?? ''} onChange={e => setDraft({ ...draft, [key]: e.target.value })} {...props} /></label>
  );
  const form = (
    <li className="lab-line-edit" key="edit">
      {field('name', 'Test', { autoFocus: true })}
      <div className="field-pair">{field('text', 'Result')}{field('unit', 'Unit')}</div>
      <div className="field-pair">{field('low', 'Normal from', { inputMode: 'decimal' })}{field('high', 'Normal to', { inputMode: 'decimal' })}</div>
      <div className="rv-edit-btns">
        <button className="btn btn-ghost btn-sm rv-remove" onClick={remove}>Remove</button>
        <button className="btn btn-secondary btn-sm" onClick={() => setEditing(null)}>Cancel</button>
        <button className="btn btn-primary btn-sm" onClick={done}>Done</button>
      </div>
    </li>
  );
  return (
    <>
      <ul className="lab-lines">
        {results.map((r, i) => {
          if (editing === i) return form;
          const status = rangeStatus(r);
          const body = (
            <>
              <span className="lab-name"><b>{r.name}</b>{rangeText(r) && <small>normal {rangeText(r)}</small>}</span>
              <span className="lab-value"><b>{r.text} <small>{r.unit}</small></b>
                {(status === 'high' || status === 'low') && <span className="pill pill-error">{STATUS_WORD[status]}</span>}</span>
              {onChange && <Icon name="edit" size={16} />}
            </>
          );
          return <li key={i}>{onChange ? <button onClick={() => start(i)} aria-label={'Edit ' + r.name}>{body}</button> : <div>{body}</div>}</li>;
        })}
        {editing === results.length && form}
      </ul>
      {onChange && editing === null && (
        <button className="btn btn-secondary btn-sm rv-add" onClick={() => { setDraft(blank); setEditing(results.length); }}>
          <Icon name="add" size={18} /> Add a result
        </button>
      )}
    </>
  );
}
