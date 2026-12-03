import type { Response } from 'express';
import { logger } from '../config/logger.ts';

export interface ApprovalDecision {
  approved: boolean;
  note?: string;
}

interface PendingApproval {
  resolve: (decision: ApprovalDecision) => void;
  reject: (err: Error) => void;
}

interface ActiveSessionRun {
  runId: string;
  abortController: AbortController;
  pendingApprovals: Map<number, PendingApproval>;
}

export class RunBroker {
  private readonly runs = new Map<number, ActiveSessionRun>();
  private readonly subscribers = new Map<number, Set<Response>>();

  startRun(sessionId: number, runId: string): AbortController {
    const existing = this.runs.get(sessionId);
    if (existing) {
      existing.abortController.abort(new Error('Superseded by a new run'));
      for (const p of existing.pendingApprovals.values()) {
        p.reject(new Error('Run aborted'));
      }
      this.runs.delete(sessionId);
    }

    const abortController = new AbortController();
    this.runs.set(sessionId, {
      runId,
      abortController,
      pendingApprovals: new Map(),
    });
    return abortController;
  }

  isRunning(sessionId: number): boolean {
    return this.runs.has(sessionId);
  }

  attachSubscriber(sessionId: number, res: Response): void {
    let set = this.subscribers.get(sessionId);
    if (!set) {
      set = new Set();
      this.subscribers.set(sessionId, set);
    }
    set.add(res);
    res.on('close', () => {
      set?.delete(res);
      if (set && set.size === 0) {
        this.subscribers.delete(sessionId);
      }
    });
  }

  emit(sessionId: number, event: string, data: unknown): void {
    const set = this.subscribers.get(sessionId);
    if (!set) return;
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of set) {
      if (!res.writableEnded) {
        res.write(frame);
      }
    }
  }

  waitForApproval(sessionId: number, messageId: number, signal: AbortSignal): Promise<ApprovalDecision> {
    const run = this.runs.get(sessionId);
    if (!run) {
      return Promise.reject(new Error('No active run for session.'));
    }

    return new Promise<ApprovalDecision>((resolve, reject) => {
      const onAbort = () => {
        run.pendingApprovals.delete(messageId);
        reject(new Error('Run aborted while waiting for tool approval.'));
      };
      signal.addEventListener('abort', onAbort, { once: true });

      run.pendingApprovals.set(messageId, {
        resolve: (decision) => {
          signal.removeEventListener('abort', onAbort);
          run.pendingApprovals.delete(messageId);
          resolve(decision);
        },
        reject: (err) => {
          signal.removeEventListener('abort', onAbort);
          run.pendingApprovals.delete(messageId);
          reject(err);
        },
      });
    });
  }

  resolveApproval(sessionId: number, messageId: number, decision: ApprovalDecision): boolean {
    const run = this.runs.get(sessionId);
    if (!run) return false;
    const pending = run.pendingApprovals.get(messageId);
    if (!pending) return false;
    logger.info('APPROVAL', `Session #${sessionId} msg #${messageId} -> ${decision.approved ? 'APPROVED' : 'REJECTED'}`, {
      note: decision.note || null,
    });
    pending.resolve(decision);
    return true;
  }

  stopRun(sessionId: number): boolean {
    const run = this.runs.get(sessionId);
    if (!run) return false;
    logger.warn('RUN', `Stop requested for session #${sessionId} (runId=${run.runId})`);
    run.abortController.abort(new Error('Stopped by user'));
    for (const p of run.pendingApprovals.values()) {
      p.reject(new Error('Run stopped by user'));
    }
    run.pendingApprovals.clear();
    return true;
  }

  finishRun(sessionId: number): void {
    const set = this.subscribers.get(sessionId);
    if (set) {
      for (const res of set) {
        if (!res.writableEnded) {
          res.end();
        }
      }
      this.subscribers.delete(sessionId);
    }
    this.runs.delete(sessionId);
  }
}
