import { Field } from "@/src/components/form";

export type DateFieldProps = {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  testID: string;
  placeholder?: string;
  compact?: boolean;
  invalid?: boolean;
};

// Native builds retain manual entry. Metro uses date-field.web.tsx for the website.
export function DateField({ label, value, onChangeText, testID, placeholder = "DD-MM-YYYY" }: DateFieldProps) {
  return <Field label={label} value={value} onChangeText={onChangeText} testID={testID} placeholder={placeholder} autoCapitalize="none" />;
}
