import { Resend } from "resend";

const MAX_BODY_SIZE = 4096;
const MAX_NAME_LENGTH = 100;
const MAX_EMAIL_LENGTH = 254;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL_CHARACTERS = /[\x00-\x1F\x7F]/;

function errorResponse(error, status = 400) {
  return Response.json({ error }, { status });
}

async function readJsonBody(request) {
  const contentLength = request.headers.get("content-length");

  if (contentLength !== null && Number(contentLength) > MAX_BODY_SIZE) {
    return { tooLarge: true };
  }

  if (!request.body) {
    return { invalid: true };
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });

  let bytes = 0;
  let text = "";

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      bytes += value.byteLength;

      if (bytes > MAX_BODY_SIZE) {
        await reader.cancel();
        return { tooLarge: true };
      }

      text += decoder.decode(value, { stream: true });
    }

    text += decoder.decode();

    return { body: JSON.parse(text) };
  } catch {
    return { invalid: true };
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request) {
  try {
    const contentType = request.headers
      .get("content-type")
      ?.split(";")[0]
      .trim()
      .toLowerCase();

    if (contentType !== "application/json") {
      return errorResponse("Unsupported content type.", 415);
    }

    const result = await readJsonBody(request);

    if (result.tooLarge) {
      return errorResponse("Submission is too large.", 413);
    }

    if (result.invalid) {
      return errorResponse("Invalid submission.", 400);
    }

    const body = result.body;

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return errorResponse("Invalid submission.", 400);
    }

    if (
      body.contactWebsite !== undefined &&
      typeof body.contactWebsite !== "string"
    ) {
      return errorResponse("Invalid submission.", 400);
    }

    if (body.contactWebsite?.trim()) {
      // Silently discard likely automated submissions.
      return Response.json({
        success: true,
        message: "Thank you for joining the list.",
      });
    }

    if (
      typeof body.firstName !== "string" ||
      typeof body.lastName !== "string" ||
      typeof body.email !== "string"
    ) {
      return errorResponse("Invalid submission.", 400);
    }

    const firstName = body.firstName.trim();
    const lastName = body.lastName.trim();
    const email = body.email.trim().toLowerCase();

    if (!firstName || !lastName || !email) {
      return errorResponse("First name, last name, and email are required.");
    }

    if (
      firstName.length > MAX_NAME_LENGTH ||
      lastName.length > MAX_NAME_LENGTH
    ) {
      return errorResponse("The submitted name is too long.");
    }

    if (email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) {
      return errorResponse("Please enter a valid email address.");
    }

    if (
      CONTROL_CHARACTERS.test(firstName) ||
      CONTROL_CHARACTERS.test(lastName) ||
      CONTROL_CHARACTERS.test(email)
    ) {
      return errorResponse("Invalid characters in submission.");
    }

    if (
      !process.env.RESEND_API_KEY ||
      !process.env.RESEND_FROM_EMAIL ||
      !process.env.SIGNUP_RECIPIENT
    ) {
      console.error("Newsletter API configuration is missing.");

      return errorResponse(
        "Newsletter signup is temporarily unavailable.",
        503,
      );
    }

    // 11. Send the signup notification.
    const resend = new Resend(process.env.RESEND_API_KEY);

    const { error } = await resend.emails.send({
      from: process.env.RESEND_FROM_EMAIL,
      to: [process.env.SIGNUP_RECIPIENT],
      replyTo: email,
      subject: `New Sabal House signup: ${firstName} ${lastName}`,
      text: [
        "A visitor joined the Sabal House list.",
        "",
        `First name: ${firstName}`,
        `Last name: ${lastName}`,
        `Email: ${email}`,
      ].join("\n"),
    });

    if (error) {
      console.error("Resend rejected newsletter submission.");

      return errorResponse(
        "We could not submit your information. Please try again.",
        502,
      );
    }

    return Response.json(
      {
        success: true,
        message: "Thank you for joining the list.",
      },
      { status: 200 },
    );
  } catch {
    console.error("Newsletter signup route failed.");

    return errorResponse("Something went wrong. Please try again.", 500);
  }
}
