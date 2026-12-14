import React, { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

/**
 * Top-level React Error Boundary that catches runtime and Firestore permission errors
 * and renders a calm recovery screen instead of a blank page.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  /**
   * Derives error state when any descendant component throws during render or lifecycle.
   */
  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let readable = error.message || 'An unexpected error occurred.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string };
      if (parsed && typeof parsed.error === 'string') {
        readable = `Sync interrupted (${parsed.operationType ?? 'database'}): ${parsed.error}`;
      }
    } catch {
      // Keep original message if not structured JSON
    }
    return { hasError: true, message: readable };
  }

  /**
   * Logs caught component stack details for debugging.
   */
  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Folio ErrorBoundary caught error:', error, info.componentStack);
  }

  /**
   * Resets boundary state and reloads the notebook safely.
   */
  handleReset = (): void => {
    this.setState({ hasError: false, message: '' });
    window.location.reload();
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F7F6F2] text-[#101E38] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#FDFCF9] border border-[#DED9CE] rounded-2xl p-8 space-y-5">
            <h1 className="font-serif text-2xl font-semibold tracking-tight">
              Folio encountered a problem
            </h1>
            <p className="text-sm text-[#4E5B73] leading-relaxed break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={this.handleReset}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#101E38] text-[#F7F6F2] text-sm font-medium hover:bg-[#1A2D52] transition-colors cursor-pointer"
            >
              Reload Folio
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
