import { useCallback, useState } from 'react';

const readSupportMeCount = (): number | null => {
  try {
    const count = localStorage.getItem('supportMeVisitCount');
    const parsed = count ? parseInt(count, 10) : 0;
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    // Storage blocked (SecurityError) or unavailable: degrade silently.
    return null;
  }
};

const writeSupportMeCount = (value: number): void => {
  try {
    localStorage.setItem('supportMeVisitCount', value.toString());
  } catch {
    // Storage blocked (SecurityError) or full (QuotaExceededError): no-op.
  }
};

const useSupportMe = () => {
  const [showSupportMe, setShowSupportMe] = useState(false);

  const handleShowSupportMe = useCallback((value: number) => {
    const current = readSupportMeCount();
    if (current === null) {
      return;
    }
    const updated = current + value;
    if (updated >= 10) {
      setShowSupportMe(true);
      return;
    }
    writeSupportMeCount(updated);
  }, []);

  const onCloseSupportMe = useCallback((supportMeVisitCountToSet = 0) => {
    writeSupportMeCount(supportMeVisitCountToSet);
    setShowSupportMe(false);
  }, []);

  return {
    showSupportMe,
    handleShowSupportMe,
    onCloseSupportMe,
  };
};

export default useSupportMe;
