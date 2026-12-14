type Choice = {
  name: string;
  value: string;
  label: string;
  selected: boolean;
  onChange: (selected: boolean) => void;
};

export function MultiSelectOptions({ title, choices, primary }: {
  title: string;
  choices: Choice[];
  primary?: string;
}) {
  return <fieldset className="eva-options-fieldset">
    <legend>{title}</legend>
    {primary && <p className="eva-options-primary">{primary}</p>}
    <div className="eva-options-grid">
      {choices.map(({ name, value, label, selected, onChange }) =>
        <label className="eva-option" key={`${name}:${value}`}>
          <input type="checkbox" name={name} value={value} checked={selected}
            onChange={(event) => onChange(event.target.checked)} />
          <span>{label}</span>
        </label>)}
    </div>
  </fieldset>;
}
