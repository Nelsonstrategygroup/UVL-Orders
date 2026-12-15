// What ElevenLabs needs when a phone call comes in on the main line
// (12/15/26). Both agents' opening lines and prompts use dynamic variables
// that the website widget and the app's Talk button fill in. A phone call
// fills in none, and ElevenLabs hangs up when one is missing, so its
// "conversation initiation" webhook asks /api/voice/call_start for them.
// The values are the same for every call and say nothing private.

/** The reply ElevenLabs expects from a conversation initiation webhook. */
export function callStartData() {
  return {
    type: "conversation_initiation_client_data",
    dynamic_variables: {
      // Umpqua Valley Lamb (the main line).
      channel: "phone",
      greeting: "Thanks for calling Umpqua Valley Lamb. How can I help you today?",
      // UVL Staff, when a caller is passed to it: asks for the PIN.
      staff_greeting: "Staff line. Please say your PIN.",
      staff_name: "",
      secret__session_token: "",
    },
  };
}
