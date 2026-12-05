import { useMemo } from 'react';
import { Clock, Play, RefreshCw } from 'lucide-react';
import type { SchedulerJobName } from '@/src/domain/types';
import { SCHEDULER_JOBS, schedulerService } from '@/src/services/schedulerService';
import { useAppStore } from '@/src/store/useAppStore';

export function SchedulerPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const runs = useMemo(() => {
    if (!currentUser) return [];
    return schedulerService.listJobRuns(currentUser);
  }, [currentUser, dataVersion]);

  const runMap = useMemo(() => new Map(runs.map((r) => [r.jobName, r])), [runs]);

  if (!currentUser) return null;

  const handleRunJob = (jobName: SchedulerJobName, label: string) => {
    try {
      const result = schedulerService.runJob(currentUser, jobName, true);
      bumpDataVersion();
      addToast({
        title: `${label} completed`,
        description: `Processed ${result.itemsProcessed} item(s).`,
        variant: result.errorCount > 0 ? 'warning' : 'success',
      });
    } catch (err) {
      addToast({
        title: 'Scheduler error',
        description: err instanceof Error ? err.message : 'Unable to execute job.',
        variant: 'error',
      });
    }
  };

  const handleRunAll = () => {
    try {
      const { totalProcessed } = schedulerService.runAllJobs(currentUser, true);
      bumpDataVersion();
      addToast({
        title: 'All scheduler jobs completed',
        description: `Total items updated or dispatched: ${totalProcessed}.`,
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Scheduler error',
        description: err instanceof Error ? err.message : 'Unable to execute jobs.',
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
            <Clock className="w-6 h-6 brand-text" />
            Background Scheduler
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            Idempotent lifecycle automation running on app load, every 60 seconds, and on manual trigger.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRunAll}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg brand-bg"
        >
          <RefreshCw className="w-4 h-4" />
          Run Now (All Jobs)
        </button>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
        {SCHEDULER_JOBS.map((job) => {
          const run = runMap.get(job.jobName);
          return (
            <div
              key={job.jobName}
              className="p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4"
            >
              <div className="space-y-1 max-w-2xl">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="text-base font-display font-semibold">{job.label}</h2>
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    {job.jobName}
                  </span>
                </div>
                <p className="text-sm text-slate-600 dark:text-slate-300">{job.description}</p>
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-slate-400 pt-1 tabular-nums">
                  <span>Cadence: {job.cadence}</span>
                  <span>
                    Last Run:{' '}
                    {run ? new Date(run.lastRunAt).toLocaleString() : 'Not executed yet'}
                  </span>
                  <span>Items Processed: {run?.itemsProcessed ?? 0}</span>
                  <span>Errors: {run?.errorCount ?? 0}</span>
                </div>
                {run?.lastError && (
                  <p className="text-xs text-red-600 dark:text-red-400 pt-1">
                    Last Error: {run.lastError}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => handleRunJob(job.jobName, job.label)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0 self-start md:self-center"
              >
                <Play className="w-3.5 h-3.5" />
                Run Job
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
