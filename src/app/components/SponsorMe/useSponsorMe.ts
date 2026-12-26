import { useCallback, useState } from 'react';

const readVisitCount = (): number | null => {
  try {
    const visitCount = localStorage.getItem('visitCount');
    const parsed = visitCount ? parseInt(visitCount, 10) : 0;
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    // Storage blocked (SecurityError) or unavailable: degrade silently.
    return null;
  }
};

const writeVisitCount = (value: number): void => {
  try {
    localStorage.setItem('visitCount', value.toString());
  } catch {
    // Storage blocked (SecurityError) or full (QuotaExceededError): no-op.
  }
};

const useSponsorMe = () => {
  const [showSponsorMe, setShowSponsorMe] = useState(false);

  const handleShowSponsorMe = useCallback(() => {
    const count = readVisitCount();
    if (count === null) {
      return;
    }
    if (count >= 2) {
      setShowSponsorMe(true);
    }
    writeVisitCount(count + 1);
  }, []);

  const onCloseSponsorMe = useCallback((visitCountToSet = 0) => {
    writeVisitCount(visitCountToSet);
    setShowSponsorMe(false);
  }, []);

  return {
    showSponsorMe,
    handleShowSponsorMe,
    onCloseSponsorMe,
  };
};

export default useSponsorMe;
