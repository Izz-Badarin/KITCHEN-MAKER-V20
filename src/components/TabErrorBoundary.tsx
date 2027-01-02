import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

interface TabErrorBoundaryProps {
  resetKey: string;
  children: ReactNode;
}

interface TabErrorBoundaryState {
  error: Error | null;
}

/**
 * Isolates rendering or lazy-chunk loading errors inside the active workspace tab
 * so one failed view (e.g., offline after an update) never crashes the entire app.
 */
export class TabErrorBoundary extends Component<TabErrorBoundaryProps, TabErrorBoundaryState> {
  state: TabErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): TabErrorBoundaryState {
    return { error };
  }

  componentDidUpdate(prevProps: TabErrorBoundaryProps): void {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[CNC-PRO] Tab render error:", error, info.componentStack);
  }

  private handleRetry = () => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const isChunkError = /loading chunk|dynamically imported module|failed to fetch/i.test(error.message);

    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-300">
          <AlertTriangle size={22} />
        </div>
        <h2 className="text-base font-semibold text-ink-100">
          {isChunkError ? "This view could not load" : "Something went wrong in this tab"}
        </h2>
        <p className="max-w-md text-xs leading-relaxed text-ink-400">
          {isChunkError
            ? "The module may still be downloading or unavailable offline. Try again, or reload the app to refresh cached files."
            : error.message || "An unexpected error interrupted this view. Your project data is safe."}
        </p>
        <div className="mt-1 flex items-center gap-2">
          <button
            type="button"
            onClick={this.handleRetry}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700"
          >
            <RefreshCw size={13} /> Retry Tab
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-white/15 px-3 py-1.5 text-xs font-medium text-ink-200 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
          >
            Reload App
          </button>
        </div>
      </div>
    );
  }
}
