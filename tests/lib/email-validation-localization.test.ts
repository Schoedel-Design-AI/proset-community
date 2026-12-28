import assert from "node:assert/strict";
import { test } from "node:test";
import { validateEmailAddress, getEmailValidationErrorKey } from "../../shared/email-validation";

test("email validation returns stable error codes for localization", () => {
  assert.equal(validateEmailAddress("").errorCode, "required");
  assert.equal(getEmailValidationErrorKey(validateEmailAddress("")), "login.emailRequired");
  assert.equal(validateEmailAddress("not-an-email").errorCode, "invalid");
  assert.equal(getEmailValidationErrorKey(validateEmailAddress("not-an-email")), "login.emailInvalid");
  const suggestion = validateEmailAddress("barry@gamil.com");
  assert.equal(suggestion.errorCode, "suggestion");
  assert.equal(suggestion.suggestedEmail, "barry@gmail.com");
  assert.equal(getEmailValidationErrorKey(suggestion), "login.emailSuggestion");
});
