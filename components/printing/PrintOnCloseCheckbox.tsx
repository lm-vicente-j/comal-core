"use client";

import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

interface PrintOnCloseCheckboxProps {
  id: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
}

export function PrintOnCloseCheckbox({
  id,
  checked,
  onCheckedChange,
  disabled = false,
  className = "",
}: PrintOnCloseCheckboxProps) {
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => onCheckedChange(value === true)}
      />
      <Label
        htmlFor={id}
        className="cursor-pointer text-sm font-normal text-gray-700"
      >
        Impresión de recibo
      </Label>
    </div>
  );
}
