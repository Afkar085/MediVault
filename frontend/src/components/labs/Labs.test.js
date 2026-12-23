import { fireEvent, render, screen, within } from '@testing-library/react';
import App from '../../App';
import { setDemo } from '../../demo';
import LabResults, { labPayload } from './LabResults';

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); window.history.replaceState(null, '', '/?demo'); });
afterEach(() => setDemo(false));

test('the lab tile opens each test over time, and a reading opens its report', async () => {
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '3 lab reports' }));
  const row = await screen.findByRole('button', { name: /haemoglobin.*13\.4/i });
  expect(row).toHaveTextContent(/up 1\.3 since/);
  fireEvent.click(row);
  expect(await screen.findByRole('img', { name: /haemoglobin, 3 readings/i })).toBeInTheDocument();
  const readings = screen.getByRole('list', { name: /haemoglobin readings/i });
  expect(within(readings).getAllByRole('listitem')).toHaveLength(3);
  expect(readings).toHaveTextContent('Low');
  fireEvent.click(within(readings).getAllByRole('button')[0]);
  expect(await screen.findByRole('button', { name: /see over time/i })).toBeInTheDocument();
});

test('a wrong number is fixed in place, and its status follows', () => {
  let rows = [{ name: 'Hb', value: 134, text: '134', unit: 'g/dL', low: 12, high: 15.5 }];
  const onChange = jest.fn(next => { rows = next; });
  const { rerender } = render(<LabResults results={rows} onChange={onChange} />);
  expect(screen.getByText('High')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Edit Hb' }));
  fireEvent.change(screen.getByLabelText('Result'), { target: { value: '13.4' } });
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  rerender(<LabResults results={rows} onChange={onChange} />);
  expect(screen.queryByText('High')).toBeNull();
  expect(labPayload(rows)).toEqual([{ name: 'Hb', text: '13.4', unit: 'g/dL', low: 12, high: 15.5 }]);
});
