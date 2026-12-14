import { Checkbox } from "./ui/shadcn/checkbox";
import { Label } from "./ui/shadcn/label";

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
        <Label className="eva-option" key={`${name}:${value}`}>
          <Checkbox name={name} value={value} checked={selected}
            onCheckedChange={(checked) => onChange(checked === true)} />
          <span>{label}</span>
        </Label>)}
    </div>
  </fieldset>;
}
