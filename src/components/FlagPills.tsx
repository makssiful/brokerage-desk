import { ALL_FLAG_CODES, FLAG_DEFINITIONS } from "../domain/tariffs";

export function FlagPills({ flags }: { flags: string[] }) {
  const list = (flags || []).filter(Boolean);
  if (!list.length) return <span className="pill none">None</span>;
  return (
    <>
      {list.map((code) => {
        const def = FLAG_DEFINITIONS[code];
        return (
          <span
            key={code}
            className={`pill ${def ? def.tone : "none"}`}
            title={def?.checklistPrompt || code}
          >
            {def ? def.label : code}
          </span>
        );
      })}
    </>
  );
}

export function FlagPicker({
  value,
  onChange,
}: {
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const selected = new Set(value);
  const toggle = (code: string) => {
    const next = new Set(selected);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    onChange(Array.from(next));
  };

  const groups: Array<{ title: string; codes: string[] }> = [
    {
      title: "Tariff / Remedy",
      codes: ALL_FLAG_CODES.filter((c) => FLAG_DEFINITIONS[c].category !== "PGA"),
    },
    {
      title: "Partner Government Agencies (PGA)",
      codes: ALL_FLAG_CODES.filter((c) => FLAG_DEFINITIONS[c].category === "PGA"),
    },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {groups.map((g) => (
        <div key={g.title}>
          <div className="hint" style={{ marginBottom: 4 }}>
            {g.title}
          </div>
          <div className="flag-grid">
            {g.codes.map((code) => {
              const def = FLAG_DEFINITIONS[code];
              const isOn = selected.has(code);
              return (
                <button
                  key={code}
                  type="button"
                  className={`flag-chip ${isOn ? "selected" : ""}`}
                  onClick={() => toggle(code)}
                >
                  {def.label}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
