import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { countryForE164, COUNTRIES, CurrencyInput, formatMinor, parseMinor, PhoneInput, toE164, type MoneyValue } from './inputs';

describe('money helpers', () => {
  it('parses decimals to minor units without floats', () => {
    expect(parseMinor('1,250,000.5')).toBe('125000050');
    expect(parseMinor('0.07')).toBe('7');
    expect(parseMinor('12')).toBe('1200');
    expect(parseMinor('abc')).toBeNull();
    expect(parseMinor('')).toBeNull();
    expect(parseMinor('90071992547409.93')).toBe('9007199254740993');
  });
  it('formats minor units', () => {
    expect(formatMinor('125000000')).toBe('1,250,000.00');
    expect(formatMinor('5')).toBe('0.05');
    expect(formatMinor('-1050')).toBe('-10.50');
    expect(formatMinor('100', 0)).toBe('100');
  });
});

describe('CurrencyInput', () => {
  it('emits the API money shape', async () => {
    const Wrap = () => {
      const [v, setV] = useState<MoneyValue>(null);
      return <><CurrencyInput aria-label="Amount" value={v} onValueChange={setV} /><output>{JSON.stringify(v)}</output></>;
    };
    render(<Wrap />);
    await userEvent.type(screen.getByLabelText('Amount'), '1250.5');
    expect(screen.getByRole('status')).toHaveTextContent('{"amountMinor":"125050","currencyCode":"NGN"}');
  });
});

describe('phone helpers', () => {
  it('builds E.164 and drops the trunk zero', () => {
    const ng = COUNTRIES[0]!;
    expect(toE164(ng, '0801 234 5678')).toBe('+2348012345678');
    expect(toE164(ng, '')).toBe('');
  });
  it('detects country by dial code', () => {
    expect(countryForE164('+2348012345678')?.iso).toBe('NG');
    expect(countryForE164('+447911123456')?.iso).toBe('GB');
  });
});

describe('PhoneInput', () => {
  it('defaults to NG and emits E.164', async () => {
    const Wrap = () => {
      const [v, setV] = useState('');
      return <><PhoneInput value={v} onValueChange={setV} /><output>{v}</output></>;
    };
    render(<Wrap />);
    expect(screen.getByRole('combobox', { name: 'Country' })).toHaveTextContent('+234');
    await userEvent.type(screen.getByRole('textbox'), '8012345678');
    expect(screen.getByRole('status')).toHaveTextContent('+2348012345678');
  });
});
