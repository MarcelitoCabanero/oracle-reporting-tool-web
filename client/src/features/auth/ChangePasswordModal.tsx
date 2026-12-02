import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, CheckCircle2, Eye, EyeOff, KeyRound } from 'lucide-react';
import { useAuth } from './AuthContext';

interface ChangePasswordModalProps {
  open: boolean;
  onClose: () => void;
}

const PASSWORD_MIN_LENGTH = 6;
const PASSWORD_MAX_LENGTH = 50;

export function ChangePasswordModal({ open, onClose }: ChangePasswordModalProps) {
  const { user, token } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [succeeded, setSucceeded] = useState(false);

  const currentInputRef = useRef<HTMLInputElement | null>(null);
  const doneButtonRef = useRef<HTMLButtonElement | null>(null);

  // Reset form state whenever modal opens or closes so no password stays in memory.
  useEffect(() => {
    if (!open) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowCurrent(false);
      setShowNew(false);
      setShowConfirm(false);
      setSubmitting(false);
      setError(null);
      setSucceeded(false);
      return;
    }

    currentInputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (open && succeeded) {
      doneButtonRef.current?.focus();
    }
  }, [open, succeeded]);

  useEffect(() => {
    if (!open) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !submitting) {
        onClose();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, submitting, onClose]);

  if (!open) return null;

  function handleBackdropClick() {
    if (!submitting) {
      onClose();
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (!currentPassword || !newPassword || !confirmPassword) {
      setError('Please fill in all password fields.');
      return;
    }

    if (newPassword.trim().length === 0) {
      setError('New password cannot contain only spaces.');
      return;
    }

    if (newPassword.length < PASSWORD_MIN_LENGTH || newPassword.length > PASSWORD_MAX_LENGTH) {
      setError(`New password must be between ${PASSWORD_MIN_LENGTH} and ${PASSWORD_MAX_LENGTH} characters.`);
      return;
    }

    if (newPassword === currentPassword) {
      setError('New password must be different from your current password.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }

    if (!token) {
      setError('Your session is not active. Please sign in again.');
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          currentPassword,
          newPassword,
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error || 'Could not update password. Please try again.');
        return;
      }

      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSucceeded(true);
    } catch {
      setError('Network error. Could not reach the server to update your password.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="modal fade show d-block change-pwd-backdrop"
      tabIndex={-1}
      onClick={handleBackdropClick}
    >
      <div
        className="modal-dialog modal-dialog-centered change-pwd-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="modal-content border-0 rounded-4 shadow-lg"
          role="dialog"
          aria-modal="true"
          aria-labelledby="change-password-title"
        >
          <div className="modal-header border-bottom py-3 px-4">
            <div className="d-flex align-items-center gap-2">
              <span className="change-pwd-title-icon" aria-hidden="true">
                <KeyRound size={17} />
              </span>
              <div>
                <h5 id="change-password-title" className="modal-title h6 fw-bold mb-0">
                  Change Password
                </h5>
                {user?.username && (
                  <div className="change-pwd-account-sub">
                    Account: <strong>{user.username}</strong>
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              className="btn-close"
              aria-label="Close"
              disabled={submitting}
              onClick={onClose}
            />
          </div>

          {succeeded ? (
            <>
              <div className="modal-body px-4 py-4">
                <div className="change-pwd-success-box" role="status" aria-live="polite">
                  <CheckCircle2 size={22} className="flex-shrink-0" aria-hidden="true" />
                  <div>
                    <div className="fw-semibold">Password updated</div>
                    <div className="small mt-1">
                      Use your new password the next time you sign in. Your current reporting session remains active.
                    </div>
                  </div>
                </div>
              </div>
              <div className="modal-footer border-top bg-light rounded-bottom-4 py-2 px-4">
                <button
                  ref={doneButtonRef}
                  type="button"
                  className="btn btn-sm btn-primary px-3"
                  onClick={onClose}
                >
                  Done
                </button>
              </div>
            </>
          ) : (
            <form onSubmit={handleSubmit} noValidate>
              <div className="modal-body px-4 py-3">
                {error && (
                  <div className="change-pwd-error-alert mb-3" role="alert">
                    <AlertCircle size={16} className="flex-shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                )}

                <div className="mb-3">
                  <label htmlFor="change-pwd-current" className="form-label small fw-semibold mb-1">
                    Current Password
                  </label>
                  <div className="change-pwd-input-wrap">
                    <input
                      ref={currentInputRef}
                      id="change-pwd-current"
                      type={showCurrent ? 'text' : 'password'}
                      className="form-control form-control-sm change-pwd-input"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      autoComplete="current-password"
                      placeholder="Enter current password"
                      disabled={submitting}
                    />
                    <button
                      type="button"
                      className="change-pwd-toggle"
                      onClick={() => setShowCurrent((prev) => !prev)}
                      aria-label={showCurrent ? 'Hide current password' : 'Show current password'}
                      aria-pressed={showCurrent}
                      disabled={submitting}
                    >
                      {showCurrent ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>

                <div className="mb-3">
                  <label htmlFor="change-pwd-new" className="form-label small fw-semibold mb-1">
                    New Password
                  </label>
                  <div className="change-pwd-input-wrap">
                    <input
                      id="change-pwd-new"
                      type={showNew ? 'text' : 'password'}
                      className="form-control form-control-sm change-pwd-input"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      autoComplete="new-password"
                      placeholder="Enter new password"
                      maxLength={PASSWORD_MAX_LENGTH}
                      aria-describedby="change-pwd-hint"
                      disabled={submitting}
                    />
                    <button
                      type="button"
                      className="change-pwd-toggle"
                      onClick={() => setShowNew((prev) => !prev)}
                      aria-label={showNew ? 'Hide new password' : 'Show new password'}
                      aria-pressed={showNew}
                      disabled={submitting}
                    >
                      {showNew ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                  <div id="change-pwd-hint" className="form-text">
                    Must be {PASSWORD_MIN_LENGTH}–{PASSWORD_MAX_LENGTH} characters and different from your current password.
                  </div>
                </div>

                <div className="mb-1">
                  <label htmlFor="change-pwd-confirm" className="form-label small fw-semibold mb-1">
                    Confirm New Password
                  </label>
                  <div className="change-pwd-input-wrap">
                    <input
                      id="change-pwd-confirm"
                      type={showConfirm ? 'text' : 'password'}
                      className="form-control form-control-sm change-pwd-input"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      autoComplete="new-password"
                      placeholder="Re-enter new password"
                      maxLength={PASSWORD_MAX_LENGTH}
                      disabled={submitting}
                    />
                    <button
                      type="button"
                      className="change-pwd-toggle"
                      onClick={() => setShowConfirm((prev) => !prev)}
                      aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
                      aria-pressed={showConfirm}
                      disabled={submitting}
                    >
                      {showConfirm ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="modal-footer border-top bg-light rounded-bottom-4 py-2 px-4">
                <button
                  type="button"
                  className="btn btn-sm btn-light border"
                  disabled={submitting}
                  onClick={onClose}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-sm btn-primary px-3 d-inline-flex align-items-center gap-2"
                  disabled={submitting}
                >
                  {submitting && (
                    <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" />
                  )}
                  <span>{submitting ? 'Updating...' : 'Update Password'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
