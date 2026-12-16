// The "What does this mean?" notes. Static text, written for a reader with no CS background:
// at most 3 sentences, any technical word explained where it first appears, what it usually means
// for the person debugging, and nothing stated as certain that is only likely.
import type { RawEvent } from '../shared/events';
import type { Step } from './story/types';

export interface Note { title: string; text: string }

const SERVER = 'a server (a computer that stores data and answers requests)';

const METHODS: Record<string, Note> = {
  GET: {
    title: 'GET request',
    text: `A GET request asks ${SERVER} to send something back, such as a page or a list. It is meant for reading only, so it normally changes nothing on the server. If the data on screen looks wrong, look at the answer that came back.`,
  },
  POST: {
    title: 'POST request',
    text: `A POST request sends information to ${SERVER}, such as a filled-in form or an item for a cart. The server usually creates something new or starts some work with it. If the page shows the wrong result afterwards, compare what was sent with what the server answered.`,
  },
  PUT: {
    title: 'PUT request',
    text: `A PUT request tells ${SERVER} to replace something it already stores with the data you send. Sending the same PUT twice should leave things the same as sending it once. If a field went missing, the request may have left it out, so check the data that was sent.`,
  },
  PATCH: {
    title: 'PATCH request',
    text: `A PATCH request asks ${SERVER} to change only some parts of something it already stores, such as one field of a profile. Only the fields included in the request should change. If something changed that you did not expect, compare the fields that were sent with the ones that changed.`,
  },
  DELETE: {
    title: 'DELETE request',
    text: `A DELETE request asks ${SERVER} to remove something it stores, such as an item in a cart. Some sites only mark the item as removed instead of erasing it. If the item is still there afterwards, read the answer to see whether the server refused.`,
  },
};

const OTHER_METHOD: Note = {
  title: 'A request',
  text: `A request is a message the page sends to ${SERVER}. The first word of the line above says what kind of request it is, such as asking for data or sending some. The answer comes back in a later step.`,
};

const CODE = 'A status code is a three-digit number a server sends back to say how a request went.';

const STATUS: Record<number, Note> = {
  200: { title: '200 OK', text: `The server did what was asked. ${CODE} If the page still looks wrong, the problem is more likely in how the page uses the answer than in the request.` },
  201: { title: '201 Created', text: `The server made something new, such as an account or an order. ${CODE} The new item usually comes back in the answer, so you can check its details there.` },
  204: { title: '204 No Content', text: `The server did what was asked and has nothing to send back. ${CODE} An empty answer is normal here, for example after deleting something.` },
  301: { title: '301 Moved Permanently', text: `The address that was asked for has a new permanent home, and the browser is told to go there instead. ${CODE} If a request seems to end up in the wrong place, check which address it was sent on to.` },
  302: { title: '302 Found (temporary redirect)', text: `The server says to look at a different address for now. ${CODE} Sites often use this to send you to a sign-in page when you are not signed in.` },
  304: { title: '304 Not Modified', text: `The server says what the browser already saved is still up to date, so nothing was sent again. ${CODE} This saves time and is normal, so you can read it like a success.` },
  400: { title: '400 Bad Request', text: `The server could not make sense of what was sent, because something was missing or in the wrong form. ${CODE} Check the data the page sent, for example a missing field or text where a number was expected.` },
  401: { title: '401 Unauthorized', text: `The server does not know who you are, usually because you are not signed in or your sign-in has run out. ${CODE} Signing in again, or checking that the page sends its sign-in token (a secret code that proves who you are), is the usual next step.` },
  403: { title: '403 Forbidden', text: `The server knows who you are but says you are not allowed to do this. ${CODE} It is about permission rather than a mistake in the data, so check that your account has the right access.` },
  404: { title: '404 Not Found', text: `The server has nothing at the address that was asked for. ${CODE} The address may have a typo, or the item may have been removed, so check the address in the step above.` },
  409: { title: '409 Conflict', text: `What was asked clashes with how things stand on the server, for example creating something that already exists. ${CODE} The answer usually says what clashed.` },
  422: { title: '422 Unprocessable Content', text: `The server understood the request, but the data broke one of its rules, such as an email address that is not valid. ${CODE} The answer usually lists which fields were rejected and why.` },
  429: { title: '429 Too Many Requests', text: `The server is limiting how often you may ask, usually because many requests arrived in a short time. ${CODE} Waiting a little before trying again normally helps, and if it keeps happening the page may be sending requests in a loop.` },
  500: { title: '500 Internal Server Error', text: `Something went wrong inside the server while it handled the request. ${CODE} The cause is usually on the server's side, and the server's own logs normally hold the real reason.` },
  502: { title: '502 Bad Gateway', text: `A server in the middle, which passes requests on to the real server, got a bad answer from the one behind it. ${CODE} This usually means the real server crashed or cannot be reached.` },
  503: { title: '503 Service Unavailable', text: `The server cannot take requests right now, often because it is overloaded or being restarted. ${CODE} Trying again after a short wait often works, and if it stays down the people running the server need to look.` },
  504: { title: '504 Gateway Timeout', text: `A server in the middle gave up waiting for the server behind it to answer. ${CODE} The real server is probably too slow or stuck, so trying again may work but the slowness is the thing to fix.` },
};

const FAMILY: Record<number, Note> = {
  2: { title: 'A 2xx answer (success)', text: `The server did what was asked. ${CODE} Codes from 200 to 299 mean success.` },
  3: { title: 'A 3xx answer (redirect)', text: `The server is pointing the browser somewhere else, or saying nothing has changed. ${CODE} Codes from 300 to 399 are usually followed by the browser without any help.` },
  4: { title: 'A 4xx answer (a problem with the request)', text: `The server says there was a problem with what was asked, such as wrong data, a missing sign-in or a missing page. ${CODE} Codes from 400 to 499 usually mean the fix is on the side of whoever sent the request.` },
  5: { title: 'A 5xx answer (a problem on the server)', text: `The server ran into trouble while handling the request. ${CODE} Codes from 500 to 599 usually mean the cause is on the server's side, and its logs normally say more.` },
};

const OTHER_STATUS: Note = {
  title: 'Server answer',
  text: `This is the answer the server gave to the request. ${CODE} Codes from 200 to 299 mean success, and codes from 400 upwards mean something went wrong.`,
};

const FAILED: Note = {
  title: 'The request never got an answer',
  text: 'The request did not reach a server, or no usable answer came back. Common reasons are being offline, a wrong address, a server that is switched off, or a browser security rule (called CORS) that blocks one site from talking to another server. Check the address and make sure the server is running.',
};

const ERROR_PATTERNS: { test: RegExp; note: (m: RegExpExecArray) => Note }[] = [
  {
    test: /Cannot read propert(?:y|ies) of (undefined|null)/i,
    note: (m) => ({
      title: `Cannot read properties of ${m[1].toLowerCase()}`,
      text: m[1].toLowerCase() === 'null'
        ? 'The code tried to look inside something that is null, which means it holds nothing on purpose. This usually happens when data has not arrived yet or something was not found. Look at the line named in the error and check what is empty there.'
        : 'The code tried to look inside something that is undefined, which means no value has been set. This usually happens when data has not arrived yet or a name is misspelled. Look at the line named in the error and check what is missing there.',
    }),
  },
  {
    test: /is not defined/i,
    note: () => ({
      title: 'Name is not defined',
      text: 'The code used a name, such as a variable (a labelled box that holds a value), that it was never told about. Usually the name is misspelled, an import is missing, or it is used before it is created. Check how the name is spelled and where it should come from.',
    }),
  },
  {
    test: /is not a function/i,
    note: () => ({
      title: 'Not a function',
      text: 'The code tried to run something as a function (a reusable set of instructions), but it is something else. Often the name is misspelled, an import is wrong, or the data is not the kind that was expected, such as a list that never arrived. Check what the value really is at the line named in the error.',
    }),
  },
  {
    test: /Failed to fetch/i,
    note: () => ({
      title: 'Failed to fetch',
      text: 'The browser could not complete a request, which is a message sent to a server. This is different from a server saying no, because nothing usable came back at all. Common causes are being offline, a wrong address, a server that is off, or a browser security rule (called CORS) blocking the request.',
    }),
  },
  {
    test: /Unexpected token[\s\S]*JSON|is not valid JSON/i,
    note: () => ({
      title: 'Unexpected token in JSON',
      text: 'The code tried to read some text as JSON, a common text format for sending data, but the text was not valid JSON. This often happens when the server answered with a web page or an error message instead of data. Look at the answer to see what actually came back.',
    }),
  },
  {
    test: /Maximum update depth exceeded/i,
    note: () => ({
      title: 'Maximum update depth exceeded',
      text: 'React, the library that draws the page, found a component (one piece of the screen) that keeps changing its own saved data again and again without stopping. This is usually caused by changing saved data while drawing, or by an effect that triggers itself. Look for the code that changes saved data and see what makes it run again.',
    }),
  },
];

const GENERAL_ERROR: Note = {
  title: 'An error',
  text: 'An error means the code hit a problem it could not handle, so it stopped what it was doing. The message says what went wrong, and the file and line show where. Start with the message and then the first function in the chain that comes from your own code.',
};

const CONSOLE_ERROR: Note = {
  title: 'A logged error',
  text: 'The code reported a problem on purpose and carried on running. This does not always mean the page is broken. Read the message to see whether it is something you need to fix.',
};

const STATE_NOTE: Note = {
  title: 'Saved data changed',
  text: 'Saved data (React calls it state) is information that a piece of the screen, called a component, remembers, such as the items in a cart. When it changes, React, the library that draws the page, updates the screen to match. The before and after values show exactly what changed.',
};

const REDRAW_NOTE: Note = {
  title: 'The screen updated',
  text: 'React, the library that draws the page, redrew the parts of the screen that depend on data that changed. A component is one reusable piece of the screen, such as a button or a product card. Many components redrawing at once is common and does not mean something went wrong.',
};

const HANDLER_NOTE: Note = {
  title: 'A function ran',
  text: 'A handler is a function (a reusable set of instructions) that the page attached to something on the screen, so that it runs when you click or type there. Your action started it. What it does next, such as sending a request or changing saved data, shows up in the steps that follow.',
};

export function explain(step: Step): Note | null {
  const ev: RawEvent | undefined = step.events[0];
  if (!ev) return null;
  switch (step.kind) {
    case 'request': {
      if (ev.type !== 'request') return null;
      return METHODS[ev.method.toUpperCase()] ?? OTHER_METHOD;
    }
    case 'response': {
      if (ev.type !== 'response') return null;
      if (ev.failure) return FAILED;
      const known = STATUS[ev.status];
      if (known) return known;
      return FAMILY[Math.floor(ev.status / 100)] ?? OTHER_STATUS;
    }
    case 'error': {
      if (ev.type !== 'error') return null;
      for (const p of ERROR_PATTERNS) {
        const m = p.test.exec(ev.message);
        if (m) return p.note(m);
      }
      return ev.kind === 'console' ? CONSOLE_ERROR : GENERAL_ERROR;
    }
    case 'state': return STATE_NOTE;
    case 'redraw': return REDRAW_NOTE;
    case 'handler': return HANDLER_NOTE;
    default: return null;
  }
}
