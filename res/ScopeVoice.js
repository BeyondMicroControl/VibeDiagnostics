"use strict";

function ScopeVoice({onCommand, onStatus})
{
    const ACTIONS = {
        "go": "capture",
        "stop": "cancel",
        "up": "vertical-in",
        "down": "vertical-out",
        "right": "horizontal-in",
        "left": "horizontal-out",
        "one": "ch1",
        "two": "ch2",
        "yes": "next-label"
    };
    const DIGITS = ["zero","one","two","three","four","five","six","seven","eight","nine"];
    const MAX_DIGITS = 6;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    this.supported = typeof VoiceCommands === "function" &&
        typeof window.navigator.mediaDevices?.getUserMedia === "function" &&
        typeof AudioContext?.prototype.createScriptProcessor === "function";

    let oVoiceCommands = null;
    let session = null;
    let labelDigits = null;

    function editLabel(word)
    {
        if (word === "no")
        {
            labelDigits = null;
            onStatus("ID entry cancelled", true);
            return;
        }
        if (word === "yes" && labelDigits.length)
        {
            const label = "M" + labelDigits.padStart(2, "0");
            labelDigits = null;
            onStatus("Measurement " + label, true);
            onCommand({action: "label", label: label});
            return;
        }

        const digit = DIGITS.indexOf(word);
        if (digit >= 0)
        {
            if (labelDigits.length === MAX_DIGITS)
            {
                labelDigits = null;
                onStatus("ID too long. Say zero to try again.", true);
                return;
            }
            labelDigits += digit;
        }
        const prompt = labelDigits ? "M" + labelDigits + " — yes to apply, no to discard" :
            "Say the ID digits, or no to discard";
        onStatus(prompt, true);
    }

    function handleWord(word)
    {
        // Keep timer cancellation available even while an ID is being dictated.
        if (word === "stop")
        {
            labelDigits = null;
        }
        else if (labelDigits !== null)
        {
            editLabel(word);
            return;
        }
        else if (word === "zero")
        {
            labelDigits = "";
            onStatus("Say the ID digits, then yes", true);
            return;
        }

        if (Object.hasOwn(ACTIONS, word))
        {
            onStatus("Heard “" + word + "”", true);
            onCommand({action: ACTIONS[word]});
        }
    }

    function endSession(message)
    {
        session = null;
        labelDigits = null;
        oVoiceCommands?.stop();
        onStatus(message, false);
    }

    this.stop = function()
    {
        endSession(this.supported ? "Voice off" : "Local voice unavailable. Use the countdown.");
    };

    this.start = async function()
    {
        if (!this.supported || session)
        {
            return;
        }

        // A permission prompt can outlive a disable, disconnect or subsequent start.
        const current = {isListening: false, pendingWord: null};
        session = current;
        onStatus("Starting local microphone…", true);

        function fail(error)
        {
            if (session !== current)
            {
                return;
            }
            const message = error.name === "NotAllowedError" ?
                "Microphone permission denied. Check browser settings or use the countdown." :
                "Voice unavailable. " + error.message;
            endSession(message);
        }

        try
        {
            // Keep the model warm across toggles. Only this scope consumes its commands.
            if (!oVoiceCommands)
            {
                oVoiceCommands = new VoiceCommands({emitWindowEvent: false});
            }
            oVoiceCommands.onError = fail;
            // A fading word can produce two confident windows for a different action.
            // Confirm on the next prediction before changing a scale, label or acquisition.
            oVoiceCommands.onScores = function(result)
            {
                if (session !== current || !current.pendingWord)
                {
                    return;
                }
                const word = current.pendingWord;
                current.pendingWord = null;
                if (result.isMatch && result.word === word)
                {
                    handleWord(word);
                }
            };
            oVoiceCommands.onCommand = function(word)
            {
                if (session !== current || !current.isListening)
                {
                    return;
                }
                if (word === "stop")
                {
                    // Countdown cancellation should never wait for another prediction.
                    current.pendingWord = null;
                    handleWord(word);
                    return;
                }
                current.pendingWord = word;
            };
            const started = await oVoiceCommands.start();
            if (session !== current)
            {
                return;
            }
            if (!started)
            {
                endSession("Microphone did not start. Try again or use the countdown.");
                return;
            }
            current.isListening = true;
            onStatus("Listening locally — say “go” to capture", true);
        }
        catch (error)
        {
            fail(error);
        }
    };
}
