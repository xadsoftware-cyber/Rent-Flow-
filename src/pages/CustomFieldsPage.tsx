import React, { useMemo, useState } from 'react';
import { Pencil, Plus, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { ConfirmDialog } from '@/src/components/ConfirmDialog';
import type {
  CustomFieldDefinition,
  CustomFieldEntity,
  CustomFieldType,
} from '@/src/domain/types';
import { customFieldService } from '@/src/services/customFieldService';
import { useAppStore } from '@/src/store/useAppStore';

export function CustomFieldsPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [activeEntity, setActiveEntity] = useState<CustomFieldEntity>('UNIT');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingField, setEditingField] = useState<CustomFieldDefinition | null>(null);
  const [label, setLabel] = useState('');
  const [key, setKey] = useState('');
  const [type, setType] = useState<CustomFieldType>('text');
  const [optionsText, setOptionsText] = useState('');
  const [required, setRequired] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<CustomFieldDefinition | null>(null);

  const definitions = useMemo(() => {
    if (!currentUser) return [];
    return customFieldService.listDefinitions(currentUser, activeEntity);
  }, [currentUser, activeEntity, dataVersion]);

  if (!currentUser) return null;

  const openCreate = () => {
    setEditingField(null);
    setLabel('');
    setKey('');
    setType('text');
    setOptionsText('');
    setRequired(false);
    setModalOpen(true);
  };

  const openEdit = (def: CustomFieldDefinition) => {
    setEditingField(def);
    setLabel(def.label);
    setKey(def.key);
    setType(def.type);
    setOptionsText(def.options.join(', '));
    setRequired(def.required);
    setModalOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const options = optionsText
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean);

      if (editingField) {
        customFieldService.updateDefinition(currentUser, editingField.id, {
          label,
          type,
          options,
          required,
        });
        addToast({ title: 'Custom field updated', variant: 'success' });
      } else {
        customFieldService.createDefinition(currentUser, {
          entity: activeEntity,
          label,
          key,
          type,
          options,
          required,
        });
        addToast({
          title: 'Custom field added',
          description: `"${label}" is now active across forms, filters, details, and CSV exports.`,
          variant: 'success',
        });
      }
      bumpDataVersion();
      setModalOpen(false);
    } catch (err) {
      addToast({
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Invalid custom field.',
        variant: 'error',
      });
    }
  };

  const handleDeleteConfirm = () => {
    if (!deleteTarget) return;
    try {
      customFieldService.deleteDefinition(currentUser, deleteTarget.id);
      bumpDataVersion();
      setDeleteTarget(null);
      addToast({ title: 'Custom field removed', variant: 'info' });
    } catch (err) {
      setDeleteTarget(null);
      addToast({
        title: 'Delete failed',
        description: err instanceof Error ? err.message : 'Error.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
            <SlidersHorizontal className="w-6 h-6 brand-text" />
            Custom Field Builder
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            Define custom attributes for Units or Buildings. Changes appear immediately in forms,
            details, filters, and CSV exports.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg brand-bg whitespace-nowrap self-start"
        >
          <Plus className="w-4 h-4" />
          Add {activeEntity === 'UNIT' ? 'Unit' : 'Building'} Field
        </button>
      </div>

      {/* Entity Switcher */}
      <div className="inline-flex p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg">
        {(['UNIT', 'BUILDING'] as const).map((ent) => (
          <button
            key={ent}
            type="button"
            onClick={() => setActiveEntity(ent)}
            className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors ${
              activeEntity === ent
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            {ent === 'UNIT' ? 'Unit Fields' : 'Building Fields'}
          </button>
        ))}
      </div>

      {/* Fields Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/40">
                <th className="py-3 px-4">Label</th>
                <th className="py-3 px-4">Key</th>
                <th className="py-3 px-4">Data Type</th>
                <th className="py-3 px-4">Required</th>
                <th className="py-3 px-4">Options</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {definitions.map((def) => (
                <tr key={def.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-3 px-4 font-semibold">{def.label}</td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-500 dark:text-slate-400">
                    {def.key}
                  </td>
                  <td className="py-3 px-4 capitalize">{def.type}</td>
                  <td className="py-3 px-4">{def.required ? 'Yes' : 'Optional'}</td>
                  <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                    {def.options.length > 0 ? def.options.join(', ') : '—'}
                  </td>
                  <td className="py-3 px-4 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEdit(def)}
                        aria-label={`Edit ${def.label}`}
                        className="p-1.5 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(def)}
                        aria-label={`Delete ${def.label}`}
                        className="p-1.5 rounded border border-slate-300 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {definitions.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                    No custom fields defined for {activeEntity.toLowerCase()}s yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create/Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSave}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold">
                {editingField
                  ? `Edit ${editingField.label}`
                  : `Add ${activeEntity === 'UNIT' ? 'Unit' : 'Building'} Custom Field`}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label htmlFor="cf-label" className="block text-sm font-medium mb-1">
                Field Label *
              </label>
              <input
                id="cf-label"
                required
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. Balcony Area or Chiller Provider"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            {!editingField && (
              <div>
                <label htmlFor="cf-key" className="block text-sm font-medium mb-1">
                  Machine Key (auto-generated if blank)
                </label>
                <input
                  id="cf-key"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  placeholder="e.g. chiller_provider"
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            )}

            <div>
              <label htmlFor="cf-type" className="block text-sm font-medium mb-1">
                Value Type *
              </label>
              <select
                id="cf-type"
                value={type}
                onChange={(e) => setType(e.target.value as CustomFieldType)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="text">Text</option>
                <option value="number">Number</option>
                <option value="date">Date</option>
                <option value="select">Select (Dropdown)</option>
                <option value="boolean">Boolean (Yes / No)</option>
              </select>
            </div>

            {type === 'select' && (
              <div>
                <label htmlFor="cf-options" className="block text-sm font-medium mb-1">
                  Dropdown Options (comma-separated) *
                </label>
                <input
                  id="cf-options"
                  required
                  value={optionsText}
                  onChange={(e) => setOptionsText(e.target.value)}
                  placeholder="Empower, Tabreed, District Cooling"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            )}

            <label className="flex items-center gap-2.5 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={required}
                onChange={(e) => setRequired(e.target.checked)}
                className="h-4 w-4 accent-[var(--brand-primary)]"
              />
              <span>Required field</span>
            </label>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-medium rounded-lg brand-bg">
                Save Field
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Delete "${deleteTarget?.label}"?`}
        description="This removes the custom field definition from forms, filters, and future CSV exports."
        confirmLabel="Delete Field"
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDeleteConfirm}
      />
    </div>
  );
}
