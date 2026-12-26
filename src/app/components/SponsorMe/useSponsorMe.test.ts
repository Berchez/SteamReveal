import { act, renderHook } from '@testing-library/react';
import useSponsorMe from './useSponsorMe';

describe('useSponsorMe', () => {
  beforeEach(() => {
    window.localStorage.clear();
    jest.restoreAllMocks();
  });

  it('shows the modal once visitCount reaches 2 and increments the counter', () => {
    const { result } = renderHook(() => useSponsorMe());

    expect(result.current.showSponsorMe).toBe(false);

    act(() => {
      result.current.handleShowSponsorMe();
    });
    expect(result.current.showSponsorMe).toBe(false);
    expect(window.localStorage.getItem('visitCount')).toBe('1');

    act(() => {
      result.current.handleShowSponsorMe();
    });
    expect(result.current.showSponsorMe).toBe(false);
    expect(window.localStorage.getItem('visitCount')).toBe('2');

    act(() => {
      result.current.handleShowSponsorMe();
    });
    expect(result.current.showSponsorMe).toBe(true);
    expect(window.localStorage.getItem('visitCount')).toBe('3');
  });

  it('resets or sets visitCount on close', () => {
    window.localStorage.setItem('visitCount', '2');
    const { result } = renderHook(() => useSponsorMe());

    act(() => {
      result.current.handleShowSponsorMe();
    });
    expect(result.current.showSponsorMe).toBe(true);

    act(() => {
      result.current.onCloseSponsorMe(-30);
    });
    expect(result.current.showSponsorMe).toBe(false);
    expect(window.localStorage.getItem('visitCount')).toBe('-30');
  });

  it('degrades silently without throwing when localStorage throws SecurityError', () => {
    const securityError = new DOMException('Access denied', 'SecurityError');
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw securityError;
    });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw securityError;
    });

    const { result } = renderHook(() => useSponsorMe());

    expect(() => {
      act(() => {
        result.current.handleShowSponsorMe();
      });
    }).not.toThrow();
    expect(result.current.showSponsorMe).toBe(false);

    expect(() => {
      act(() => {
        result.current.onCloseSponsorMe(0);
      });
    }).not.toThrow();
    expect(result.current.showSponsorMe).toBe(false);
  });

  it('degrades silently without throwing when localStorage.setItem throws QuotaExceededError', () => {
    const quotaError = new DOMException('Quota exceeded', 'QuotaExceededError');
    window.localStorage.setItem('visitCount', '2');
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw quotaError;
    });

    const { result } = renderHook(() => useSponsorMe());

    expect(() => {
      act(() => {
        result.current.handleShowSponsorMe();
      });
    }).not.toThrow();
    expect(result.current.showSponsorMe).toBe(true);

    expect(() => {
      act(() => {
        result.current.onCloseSponsorMe(0);
      });
    }).not.toThrow();
    expect(result.current.showSponsorMe).toBe(false);
  });
});
