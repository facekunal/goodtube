export function ErrorBanner({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="banner" role="alert">
      <p>{message}</p>
      <button className="act" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}
