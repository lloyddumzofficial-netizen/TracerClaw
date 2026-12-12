export default function WorkspaceOpenError({ message, onRetry, onHome }) {
  return (
    <div className="empty-state">
      <h3 role="alert">{message}</h3>
      <div className="workspace-open-actions">
        <button type="button" className="studio-ghost-btn" onClick={onRetry}>Retry opening project</button>
        <button type="button" className="studio-ghost-btn" onClick={onHome}>Back to Projects</button>
      </div>
    </div>
  );
}
