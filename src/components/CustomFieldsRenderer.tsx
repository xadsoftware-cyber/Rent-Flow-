import type {
  CustomFieldDefinition,
  CustomFieldValue,
  CustomFieldValues,
} from '@/src/domain/types';

interface CustomFieldsFormSectionProps {
  definitions: CustomFieldDefinition[];
  values: CustomFieldValues;
  onChange: (nextValues: CustomFieldValues) => void;
  idPrefix?: string;
}

export function CustomFieldsFormSection({
  definitions,
  values,
  onChange,
  idPrefix = 'cf',
}: CustomFieldsFormSectionProps) {
  if (definitions.length === 0) {
    return null;
  }

  const updateField = (key: string, value: CustomFieldValue) => {
    onChange({ ...values, [key]: value });
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {definitions.map((def) => {
          const inputId = `${idPrefix}_${def.key}`;
          const rawVal = values[def.key];

          if (def.type === 'boolean') {
            return (
              <div key={def.id} className="sm:col-span-2 flex items-center gap-3 pt-1">
                <input
                  id={inputId}
                  type="checkbox"
                  checked={Boolean(rawVal)}
                  onChange={(e) => updateField(def.key, e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 accent-[var(--brand-primary)]"
                />
                <label
                  htmlFor={inputId}
                  className="text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  {def.label}
                  {def.required && <span className="text-red-500 ml-1">*</span>}
                </label>
              </div>
            );
          }

          if (def.type === 'select') {
            return (
              <div key={def.id}>
                <label
                  htmlFor={inputId}
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5"
                >
                  {def.label}
                  {def.required && <span className="text-red-500 ml-1">*</span>}
                </label>
                <select
                  id={inputId}
                  value={rawVal !== null && rawVal !== undefined ? String(rawVal) : ''}
                  onChange={(e) => updateField(def.key, e.target.value)}
                  required={def.required}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 brand-ring"
                >
                  <option value="">Select {def.label}...</option>
                  {def.options.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
            );
          }

          return (
            <div key={def.id}>
              <label
                htmlFor={inputId}
                className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5"
              >
                {def.label}
                {def.required && <span className="text-red-500 ml-1">*</span>}
              </label>
              <input
                id={inputId}
                type={def.type === 'number' ? 'number' : def.type === 'date' ? 'date' : 'text'}
                step={def.type === 'number' ? 'any' : undefined}
                value={rawVal !== null && rawVal !== undefined ? String(rawVal) : ''}
                onChange={(e) => updateField(def.key, e.target.value)}
                required={def.required}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 brand-ring"
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function CustomFieldsDetailList({
  definitions,
  values,
}: {
  definitions: CustomFieldDefinition[];
  values: CustomFieldValues;
}) {
  if (definitions.length === 0) {
    return null;
  }

  return (
    <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      {definitions.map((def) => {
        const val = values[def.key];
        let display = '—';
        if (def.type === 'boolean') {
          display = val === true ? 'Yes' : val === false ? 'No' : '—';
        } else if (val !== undefined && val !== null && String(val).trim() !== '') {
          display = String(val);
        }

        return (
          <div
            key={def.id}
            className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800"
          >
            <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">{def.label}</dt>
            <dd className="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100 tabular-nums">
              {display}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
