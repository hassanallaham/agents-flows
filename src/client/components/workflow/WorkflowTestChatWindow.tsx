import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  GripHorizontal,
  MessageSquare,
  Play,
  RotateCcw,
  Send,
  Square,
  X,
} from 'lucide-react';
import { apiRequest } from '../../api.ts';
import { btnDangerClass, btnPrimaryClass, btnSecondaryClass, inputClass } from '../UiPrimitives.tsx';

export interface WorkflowChatMessage {
  id: number;
  role: string;
  name?: string | null;
  called_by?: string | null;
  content: string;
  reasoning?: string | null;
  approval_note?: string | null;
  status?: string;
}

interface WorkflowTestChatWindowProps {
  open: boolean;
  workflowName: string;
  defaultPrompt: string;
  sessionId: number | null;
  messages: WorkflowChatMessage[];
  traceSteps: string[];
  activeNodeLabel: string | null;
  isRunning: boolean;
  error: string | null;
  onClose: () => void;
  onResetChat: () => void;
  onSendMessage: (prompt: string) => void;
  onStopRun: () => void;
  onRefreshSession: (sessionId: number) => Promise<void>;
}

export function WorkflowTestChatWindow({
  open,
  workflowName,
  defaultPrompt,
  sessionId,
  messages,
  traceSteps,
  activeNodeLabel,
  isRunning,
  error,
  onClose,
  onResetChat,
  onSendMessage,
  onStopRun,
  onRefreshSession,
}: WorkflowTestChatWindowProps) {
  const [input, setInput] = useState('');
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [approvalNotes, setApprovalNotes] = useState<Record<number, string>>({});
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [open, messages.length, isRunning]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!dragRef.current) return;
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      setOffset({
        x: Math.min(24, Math.max(-(window.innerWidth - 460), dragRef.current.origX + dx)),
        y: Math.min(20, Math.max(-(window.innerHeight - 160), dragRef.current.origY + dy)),
      });
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  if (!open) return null;

  const submitText = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || isRunning) return;
    setInput('');
    onSendMessage(trimmed);
  };

  const handleApprove = async (messageId: number, approved: boolean) => {
    if (!sessionId) return;
    await apiRequest(`/api/sessions/${sessionId}/messages/${messageId}/approve`, {
      method: 'POST',
      body: JSON.stringify({ approved, note: approvalNotes[messageId] || '' }),
    });
    await onRefreshSession(sessionId);
  };

  return (
    <section
      aria-label="Workflow test and chat window"
      style={{ transform: `translate(${offset.x}px, ${offset.y}px)` }}
      className="fixed bottom-5 right-5 z-40 w-[440px] max-w-[calc(100vw-2rem)] h-[540px] max-h-[82vh] flex flex-col rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden"
    >
      {/* Draggable Floating Header */}
      <div
        onMouseDown={(e) => {
          dragRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            origX: offset.x,
            origY: offset.y,
          };
        }}
        className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] cursor-move select-none shrink-0"
      >
        <div className="flex items-center gap-2 min-w-0">
          <GripHorizontal className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
          <MessageSquare className="w-3.5 h-3.5 text-[var(--text-primary)] shrink-0" />
          <span className="text-xs font-bold truncate">{workflowName || 'Workflow'}</span>
          {sessionId && (
            <span className="text-[11px] font-mono text-[var(--text-muted)] tabular-nums shrink-0">
              #{sessionId}
            </span>
          )}
        </div>

        <div
          className="flex items-center gap-1 shrink-0"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={onResetChat}
            disabled={isRunning}
            title="Start new test chat session"
            aria-label="New chat session"
            className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Close test chat"
            aria-label="Close test chat"
            className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Live Trace & Error Strip */}
      {(isRunning || traceSteps.length > 0 || error) && (
        <div className="px-3.5 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/70 space-y-1 shrink-0">
          {(isRunning || traceSteps.length > 0) && (
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <div className="font-mono text-[var(--text-muted)] truncate">
                {isRunning
                  ? `Running${activeNodeLabel ? `: ${activeNodeLabel}` : '...'}`
                  : 'Last Path: '}
                {traceSteps.length > 0 && (
                  <span className="text-[var(--text-primary)]">
                    {' '}
                    {traceSteps.slice(-6).join(' -> ')}
                  </span>
                )}
              </div>
            </div>
          )}
          {error && <div className="text-xs text-red-400 font-semibold">{error}</div>}
        </div>
      )}

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-[var(--bg-canvas)]/35">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 space-y-3">
            <MessageSquare className="w-7 h-7 text-[var(--text-muted)]" />
            <div className="space-y-1">
              <div className="text-sm font-bold text-[var(--text-primary)]">Test & Chat with Workflow</div>
              <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                Send a message to run the active workflow graph. Follow-up messages continue in the same session while highlighting active nodes on the canvas.
              </p>
            </div>
            {defaultPrompt && (
              <button
                type="button"
                onClick={() => submitText(defaultPrompt)}
                disabled={isRunning}
                className={btnSecondaryClass}
              >
                <Play className="w-3.5 h-3.5" />
                <span>Run Start Trigger Prompt</span>
              </button>
            )}
          </div>
        ) : (
          messages.map((m) => {
            if (m.role === 'user') {
              return (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-md border border-[var(--border-hairline)] bg-[var(--accent-bg)] text-[var(--accent-fg)] px-3 py-2 text-xs whitespace-pre-wrap">
                    {m.content}
                  </div>
                </div>
              );
            }

            if (m.role === 'tool') {
              const isPending = m.status === 'pending_approval';
              return (
                <div
                  key={m.id}
                  className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 text-xs space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[var(--text-primary)]">
                      Tool: {m.name || 'tool'}
                    </span>
                    <span className="font-mono text-[10px] text-[var(--text-muted)]">
                      {m.status || 'completed'}
                    </span>
                  </div>
                  <pre className="text-[11px] font-mono text-[var(--text-muted)] whitespace-pre-wrap break-words max-h-28 overflow-y-auto">
                    {m.content}
                  </pre>
                  {isPending && (
                    <div className="space-y-2 pt-1.5 border-t border-[var(--border-hairline)]">
                      <input
                        id={`wf-approval-note-${m.id}`}
                        name={`wfApprovalNote_${m.id}`}
                        type="text"
                        value={approvalNotes[m.id] || ''}
                        onChange={(e) =>
                          setApprovalNotes((prev) => ({ ...prev, [m.id]: e.target.value }))
                        }
                        placeholder="Optional approval note..."
                        className={inputClass}
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleApprove(m.id, true)}
                          className={btnPrimaryClass}
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Approve</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleApprove(m.id, false)}
                          className={btnDangerClass}
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            }

            return (
              <div
                key={m.id}
                className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5 text-xs space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold text-[var(--text-primary)]">
                    {m.name || 'Workflow Assistant'}
                  </span>
                  {m.status === 'streaming' && (
                    <span className="font-mono text-amber-400">streaming...</span>
                  )}
                </div>
                {m.reasoning && (
                  <details className="text-[11px] text-[var(--text-muted)]">
                    <summary className="cursor-pointer select-none font-mono">Reasoning</summary>
                    <div className="mt-1 whitespace-pre-wrap font-mono">{m.reasoning}</div>
                  </details>
                )}
                <div className="whitespace-pre-wrap leading-relaxed text-[var(--text-primary)]">
                  {m.content || (m.status === 'streaming' ? '...' : '')}
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitText(input);
        }}
        className="p-3 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] flex items-end gap-2 shrink-0"
      >
        <textarea
          id="workflow-chat-prompt"
          name="workflowChatPrompt"
          rows={2}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              submitText(input);
            }
          }}
          placeholder="Message active workflow (Enter to send, Shift+Enter for newline)..."
          className={`${inputClass} resize-none flex-1 text-xs`}
        />
        {isRunning ? (
          <button
            type="button"
            onClick={onStopRun}
            title="Stop run"
            aria-label="Stop workflow run"
            className={`${btnDangerClass} h-10 shrink-0`}
          >
            <Square className="w-3.5 h-3.5" />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!input.trim()}
            title="Send message"
            aria-label="Send message"
            className={`${btnPrimaryClass} h-10 shrink-0`}
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        )}
      </form>
    </section>
  );
}
