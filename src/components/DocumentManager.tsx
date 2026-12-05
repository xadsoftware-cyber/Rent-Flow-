import React, { useState } from 'react';
import { Download, FileText, Trash2, Upload } from 'lucide-react';
import type { Document, DocumentEntityType } from '@/src/domain/types';
import {
  ALLOWED_DOCUMENT_MIME_TYPES,
  MAX_DOCUMENT_BYTES,
  documentService,
} from '@/src/services/documentService';
import { can } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';
import { ConfirmDialog } from './ConfirmDialog';

interface DocumentManagerProps {
  entityType: DocumentEntityType;
  entityId: string;
  documents: Document[];
  readOnly?: boolean;
  title?: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DocumentManager({
  entityType,
  entityId,
  documents,
  readOnly = false,
  title = 'Documents',
}: DocumentManagerProps) {
  const currentUser = useAppStore((s) => s.currentUser);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [pendingDelete, setPendingDelete] = useState<Document | null>(null);
  const [uploading, setUploading] = useState(false);

  if (!currentUser) return null;

  const canUpload = !readOnly && can(currentUser, 'create', 'document');
  const canDelete = !readOnly && can(currentUser, 'delete', 'document');

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!ALLOWED_DOCUMENT_MIME_TYPES.has(file.type)) {
      addToast({
        title: 'Unsupported file format',
        description: 'Please upload PDF, JPG, or PNG files only.',
        variant: 'error',
      });
      return;
    }

    if (file.size > MAX_DOCUMENT_BYTES) {
      addToast({
        title: 'File too large',
        description: 'Maximum document size is 5 MB.',
        variant: 'error',
      });
      return;
    }

    setUploading(true);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        documentService.uploadDocument(currentUser, {
          entityType,
          entityId,
          name: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
          dataUrl,
        });
        bumpDataVersion();
        addToast({ title: `Uploaded ${file.name}`, variant: 'success' });
      } catch (err) {
        addToast({
          title: 'Upload failed',
          description: err instanceof Error ? err.message : 'Unable to save document.',
          variant: 'error',
        });
      } finally {
        setUploading(false);
      }
    };
    reader.onerror = () => {
      setUploading(false);
      addToast({ title: 'Could not read file', variant: 'error' });
    };
    reader.readAsDataURL(file);
  };

  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-display font-semibold">{title}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            PDF, JPG, or PNG files up to 5 MB
          </p>
        </div>

        {canUpload && (
          <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg brand-bg cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>{uploading ? 'Uploading...' : 'Upload Document'}</span>
            <input
              type="file"
              accept=".pdf,image/jpeg,image/png,application/pdf"
              disabled={uploading}
              onChange={handleFileChange}
              className="sr-only"
            />
          </label>
        )}
      </div>

      {documents.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400 py-4 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
          No documents attached yet.
        </p>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {documents.map((doc) => (
            <li
              key={doc.id}
              className="py-3 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 shrink-0">
                  <FileText className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">{doc.name}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {formatBytes(doc.sizeBytes)} · {new Date(doc.createdAt).toLocaleDateString()}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={doc.dataUrl}
                  download={doc.name}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download
                </a>
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => setPendingDelete(doc)}
                    aria-label={`Delete ${doc.name}`}
                    className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete document?"
        description={
          pendingDelete
            ? `Are you sure you want to permanently remove "${pendingDelete.name}"?`
            : ''
        }
        confirmLabel="Delete"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (!pendingDelete) return;
          try {
            documentService.deleteDocument(currentUser, pendingDelete.id);
            bumpDataVersion();
            addToast({ title: `Deleted ${pendingDelete.name}`, variant: 'info' });
          } catch (err) {
            addToast({
              title: 'Delete failed',
              description: err instanceof Error ? err.message : 'Unable to delete document.',
              variant: 'error',
            });
          } finally {
            setPendingDelete(null);
          }
        }}
      />
    </section>
  );
}
