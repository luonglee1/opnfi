"use client";

import { fmt } from "@/lib/format";

type AmountInputProps = {
  label: string;
  value: string;
  onChange: (v: string) => void;
  balance?: bigint;
  symbol?: string;
  disabled?: boolean;
};

/** A labelled decimal input with a balance hint + MAX button. */
export function AmountInput({
  label,
  value,
  onChange,
  balance,
  symbol = "",
  disabled,
}: AmountInputProps) {
  return (
    <div>
      <div className="balance-hint">
        <span>{label}</span>
        {balance !== undefined && (
          <span>
            Balance: {fmt(balance)} {symbol}{" "}
            <button type="button" onClick={() => onChange(fmt(balance, 18))}>
              MAX
            </button>
          </span>
        )}
      </div>
      <input
        inputMode="decimal"
        placeholder="0.0"
        value={value}
        disabled={disabled}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "" || /^\d*\.?\d*$/.test(v)) onChange(v);
        }}
      />
    </div>
  );
}
