import { Check } from "lucide-react";

export function Toggle({ checked, onChange, label, icon }: { checked: boolean; onChange: (value: boolean) => void; label: string; icon?: React.ReactNode }) {
  return (
    <button type="button" role="switch" aria-checked={checked} className={`filter-toggle ${checked ? "is-on" : ""}`} onClick={() => onChange(!checked)}>
      <span className="toggle-check">{checked ? <Check size={12} strokeWidth={3} /> : icon}</span>
      <span>{label}</span>
    </button>
  );
}
