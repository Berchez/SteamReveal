// Mock Resend before importing sendFeedbackEmail
const mockSend = jest.fn();
const mockResendCtor = jest.fn();
jest.mock('resend', () => ({
  Resend: jest.fn().mockImplementation((...args: unknown[]) => {
    mockResendCtor(...args);
    return {
      emails: {
        send: (payload: unknown) => mockSend(payload),
      },
    };
  }),
}));

// Import after mock
import sendFeedbackEmail from './utils';

describe('sendFeedbackEmail', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSend.mockResolvedValue({ data: { id: 'email_123' }, error: null });
    process.env = { ...originalEnv };
    process.env.RESEND_API_KEY = 're_test_secret_key';
    process.env.FEEDBACK_RESEND_EMAIL = 'test@example.com';
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('throws error if RESEND_API_KEY is missing without constructing Resend', async () => {
    delete process.env.RESEND_API_KEY;
    await expect(
      sendFeedbackEmail({
        message: 'test',
        type: 'bug',
        page: '/',
        language: 'en',
        userAgent: 'test-agent',
      }),
    ).rejects.toThrow('Missing RESEND_API_KEY env var');
    expect(mockResendCtor).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('throws error if FEEDBACK_RESEND_EMAIL is missing', async () => {
    delete process.env.FEEDBACK_RESEND_EMAIL;
    await expect(
      sendFeedbackEmail({
        message: 'test',
        type: 'bug',
        page: '/',
        language: 'en',
        userAgent: 'test-agent',
      }),
    ).rejects.toThrow('Missing FEEDBACK_RESEND_EMAIL env var');
  });

  it('calls resend.emails.send with correct parameters, succeeds on Resend v6 { data, error: null }, and escapes HTML', async () => {
    const data = {
      message: 'Hello <script>alert("xss")</script>',
      type: 'bug',
      page: '/home?a=1&b=2',
      language: 'pt',
      userAgent: 'Mozilla/5.0',
    };

    await sendFeedbackEmail(data);

    expect(mockResendCtor).toHaveBeenCalledWith('re_test_secret_key');
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'SteamReveal <onboarding@resend.dev>',
        to: 'test@example.com',
        subject: '[Feedback][bug] SteamReveal',
        html: expect.stringContaining('&lt;script&gt;'),
      }),
    );

    // Check if ampersand is escaped in page URL if it was used in HTML
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({
        html: expect.stringContaining('/home?a=1&amp;b=2'),
      }),
    );
  });

  it('throws error when Resend v6 resolves with { data: null, error } without logging API key', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockSend.mockResolvedValueOnce({
      data: null,
      error: { message: 'Domain not verified', name: 'validation_error' },
    });

    await expect(
      sendFeedbackEmail({
        message: 'test',
        type: 'bug',
        page: '/',
        language: 'en',
        userAgent: 'test-agent',
      }),
    ).rejects.toThrow('Domain not verified');

    const logged = errorSpy.mock.calls.map((args) => args.join(' ')).join('\n');
    expect(logged).not.toContain('re_test_secret_key');
    errorSpy.mockRestore();
  });

  it('throws error when Resend v6 resolves with missing data.id', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockSend.mockResolvedValueOnce({ data: null, error: null });

    await expect(
      sendFeedbackEmail({
        message: 'test',
        type: 'bug',
        page: '/',
        language: 'en',
        userAgent: 'test-agent',
      }),
    ).rejects.toThrow();
    errorSpy.mockRestore();
  });

  it('throws error if resend rejects', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockSend.mockRejectedValueOnce(new Error('Resend failed'));

    await expect(
      sendFeedbackEmail({
        message: 'test',
        type: 'bug',
        page: '/',
        language: 'en',
        userAgent: 'test-agent',
      }),
    ).rejects.toThrow('Resend failed');
    errorSpy.mockRestore();
  });
});
