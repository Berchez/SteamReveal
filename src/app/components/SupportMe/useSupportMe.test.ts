import { act, renderHook } from '@testing-library/react';
import useSupportMe from './useSupportMe';

describe('useSupportMe', () => {
  beforeEach(() => {
    window.localStorage.clear();
    jest.restoreAllMocks();
  });

  it('accumulates weighted counts and shows the modal once reaching 10', () => {
    const { result } = renderHook(() => useSupportMe());

    act(() => {
      result.current.handleShowSupportMe(7);
    });
    expect(result.current.showSupportMe).toBe(false);
    expect(window.localStorage.getItem('supportMeVisitCount')).toBe('7');

    act(() => {
      result.current.handleShowSupportMe(3);
    });
    expect(result.current.showSupportMe).toBe(true);
  });

  it('persists the provided count and closes on onCloseSupportMe', () => {
    window.localStorage.setItem('supportMeVisitCount', '9');
    const { result } = renderHook(() => useSupportMe());

    act(() => {
      result.current.handleShowSupportMe(1);
    });
    expect(result.current.showSupportMe).toBe(true);

    act(() => {
      result.current.onCloseSupportMe(-50);
    });
    expect(result.current.showSupportMe).toBe(false);
    expect(window.localStorage.getItem('supportMeVisitCount')).toBe('-50');
  });

  it('degrades silently without throwing when localStorage throws SecurityError', () => {
    const securityError = new DOMException('Access denied', 'SecurityError');
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw securityError;
    });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw securityError;
    });

    const { result } = renderHook(() => useSupportMe());

    expect(() => {
      act(() => {
        result.current.handleShowSupportMe(10);
      });
    }).not.toThrow();
    expect(result.current.showSupportMe).toBe(false);

    expect(() => {
      act(() => {
        result.current.onCloseSupportMe(0);
      });
    }).not.toThrow();
    expect(result.current.showSupportMe).toBe(false);
  });

  it('degrades silently without throwing when localStorage.setItem throws QuotaExceededError', () => {
    const quotaError = new DOMException('Quota exceeded', 'QuotaExceededError');
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw quotaError;
    });

    const { result } = renderHook(() => useSupportMe());

    expect(() => {
      act(() => {
        result.current.handleShowSupportMe(3);
      });
    }).not.toThrow();
    expect(result.current.showSupportMe).toBe(false);

    expect(() => {
      act(() => {
        result.current.onCloseSupportMe(0);
      });
    }).not.toThrow();
    expect(result.current.showSupportMe).toBe(false);
  });
});
