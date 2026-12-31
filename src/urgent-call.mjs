const phoneNumber = /^\+[1-9]\d{6,14}$/;

export function urgentCaller(env = process.env, fetchCall = fetch) {
  const {URGENT_CALL_FROM: from, URGENT_CALL_TO: to, TWILIO_ACCOUNT_SID: account,
    TWILIO_API_KEY: key, TWILIO_API_SECRET: secret} = env;
  if (!from && !to) return undefined;
  if (!phoneNumber.test(from) || !phoneNumber.test(to) ||
      !/^AC[0-9a-f]{32}$/i.test(account) || !/^SK[0-9a-f]{32}$/i.test(key) || !secret) {
    console.error('Urgent calls require valid sender and recipient numbers and Twilio API credentials');
    return undefined;
  }

  const url = `https://api.twilio.com/2010-04-01/Accounts/${account}/Calls.json`;
  const authorization = `Basic ${Buffer.from(`${key}:${secret}`).toString('base64')}`;
  return async (message, signal) => {
    const speech = message.replace(/[<>&]/g, char => ({'<': '&lt;', '>': '&gt;', '&': '&amp;'}[char]));
    const timeout = AbortSignal.timeout(8000);
    let response;
    try {
      response = await fetchCall(url, {
        method: 'POST',
        redirect: 'error',
        headers: {authorization},
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        body: new URLSearchParams({
          From: from,
          To: to,
          // The carrier can add up to five seconds to the requested ring time.
          Timeout: '5',
          TimeLimit: '10',
          Twiml: `<Response><Say>${speech}</Say><Hangup/></Response>`
        })
      });
    } catch {
      throw Error('Urgent call request failed');
    }
    if (!response.ok) throw Error(`Urgent call returned HTTP ${response.status}`);
  };
}
