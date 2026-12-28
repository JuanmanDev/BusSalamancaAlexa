import { Directive, Response, ui } from 'ask-sdk-model';
import { HandlerInput } from 'ask-sdk-core';
import * as Alexa from 'ask-sdk-core';
import { es, plainText, type Messages } from '../i18n/index.js';
import { clockText, TOUCH_OPEN_STOP } from './MapAPL.js';

const IS_DEV = process.env.IS_DEV || '';
const APL_TOKEN_CARD = "BusSalamancaToken";

interface BusLineInfo {
    line: number | string;
    minutesRemaining: number;
    /** What to show, as the voice says it ("7 min", "unos 7 min", "5 a 9 min", "llegando"). */
    when?: string;
    /** Clock time it is due, "14:32". */
    clock?: string;
}

/** A stop offered on screen; tapping it opens its arrivals, as saying its number would. */
export interface StopChoice {
    id: string;
    label: string;
    detail?: string;
}

export const APLUtils = {
    buildCardDocument(stopNumber: string, stopAddress: string, lines: BusLineInfo[], t: Messages = es) {
        return {
            "type": "APL",
            "version": "2024.3",
            "theme": "dark",
            "import": [
                {
                    "name": "alexa-layouts",
                    "version": "1.7.0"
                }
            ],
            "styles": {
                "customStatDescriptionStyle": {
                    "extends": "textStyleCallout",
                    "values": [
                        {
                            "color": "ivory",
                            "shrink": 1,
                            "spacing": "@spacingXSmall",
                            "fontStyle": "italic",
                            "_fontSize": "@fontSizeMedium",
                            "padding": "20dp"
                        },
                        {
                            "when": "${@viewportProfile == @hubRoundSmall}",
                            "maxLines": 2,
                            "_fontSize": "@fontSizeXSmall",
                            "padding": "5dp"
                        },
                        {
                            "when": "${@viewportProfile == @tvLandscapeXLarge}",
                            "fontSize": "@fontSize2XLarge"
                        }
                    ]
                }
            },
            "mainTemplate": {
                "parameters": [
                    "gameStrings",
                    "gameStats",
                    "images"
                ],
                "items": [
                    {
                        "type": "Container",
                        "height": "100%",
                        "width": "100%",
                        "items": [
                            {
                                "type": "AlexaBackground",
                                "backgroundImageSource": "https://bussalamanca.s3.eu-west-1.amazonaws.com/publicimages/BusSalamancaBackground.png",
                                "backgroundBlur": false
                            },
                            {
                                "type": "Container",
                                "grow": 1,
                                "width": "100%",
                                "_height": "100%",
                                "alignSelf": "center",
                                "items": [
                                    {
                                        "type": "Sequence",
                                        "height": "100%",
                                        "justifyContent": "center",
                                        "items": [
                                            {
                                                "type": "AlexaHeader",
                                                "headerTitle": IS_DEV + t.screen.header(stopNumber),
                                                "headerSubtitle": stopAddress,
                                                "headerAttributionImage": "https://m.media-amazon.com/images/I/41E21ldSofL.png",
                                                "opacity": "@opacityNonResponse",
                                                "when": "${@viewportProfile != @hubRoundSmall}"
                                            },
                                            {
                                                "type": "AlexaHeader",
                                                "headerBackgroundColor": "black",
                                                "headerAttributionImage": "https://m.media-amazon.com/images/I/41E21ldSofL.png",
                                                "opacity": "@opacityNonResponse",
                                                "when": "${@viewportProfile == @hubRoundSmall}"
                                            },
                                            clockText({ "width": "100%", "textAlign": "center", "fontSize": "28dp" }),
                                            {
                                                "text": t.screen.nextLines,
                                                "textAlign": "center",
                                                "type": "Text",
                                                "when": "${@viewportProfile != @hubRoundSmall}",
                                                "width": "100%",
                                                "paddingTop": "10dp",
                                                "paddingBottom": "10dp",
                                                "direction": "row",
                                                "alignSelf": "center",
                                                "justifyContent": "center"
                                            },
                                            ...lines.map(l => ({
                                                "type": "Container",
                                                "direction": "row",
                                                "width": "100%",
                                                "alignSelf": "center",
                                                "justifyContent": "center",
                                                "items": [
                                                    {
                                                        "type": "Text",
                                                        "text": t.screen.line(l.line),
                                                        "width": "45%",
                                                        "textAlign": "right",
                                                        "alignSelf": "center"
                                                    },
                                                    {
                                                        "type": "Text",
                                                        "text": (l.when ?? t.screen.inMinutes(l.minutesRemaining))
                                                            + (l.clock ? ` · ${l.clock}` : ''),
                                                        "alignSelf": "center",
                                                        "width": "55%",
                                                        "style": "customStatDescriptionStyle"
                                                    }
                                                ]
                                            }))
                                        ]
                                    }
                                ]
                            }
                        ]
                    }
                ]
            }
        };
    },

    createDirectivePayload(stopNumber: string, stopAddress: string, lines: BusLineInfo[], t: Messages = es): Directive {
        const cardDocument = this.buildCardDocument(stopNumber, stopAddress, lines, t);
        return {
            type: 'Alexa.Presentation.APL.RenderDocument',
            token: APL_TOKEN_CARD,
            document: cardDocument
        };
    },

    buildCardTextDocument(title: string, subtitle: string | undefined, mainText: string, hint: string) {
        return {
            "type": "APL",
            "version": "2024.3",
            "theme": "dark",
            "import": [
                {
                    "name": "alexa-layouts",
                    "version": "1.7.0"
                }
            ],
            "mainTemplate": {
                "parameters": [
                    "payload"
                ],
                "item": [
                    {
                        "type": "Container",
                        "height": "100%",
                        "width": "100%",
                        "paddingTop": "16dp",
                        "paddingLeft": "16dp",
                        "paddingRight": "16dp",
                        "paddingBottom": "16dp",
                        "items": [
                            {
                                "type": "AlexaBackground",
                                "backgroundImageSource": "https://bussalamanca.s3.eu-west-1.amazonaws.com/publicimages/BusSalamancaBackground.png",
                                "backgroundBlur": false
                            },
                            {
                                "type": "AlexaHeader",
                                "headerTitle": IS_DEV + title,
                                "headerSubtitle": subtitle,
                                "headerAttributionImage": "https://m.media-amazon.com/images/I/41E21ldSofL.png",
                                "opacity": "@opacityNonResponse",
                                "when": "${@viewportProfile != @hubRoundSmall}"
                            },
                            {
                                "type": "AlexaHeader",
                                "headerBackgroundColor": "black",
                                "headerAttributionImage": "https://m.media-amazon.com/images/I/41E21ldSofL.png",
                                "opacity": "@opacityNonResponse",
                                "when": "${@viewportProfile == @hubRoundSmall}"
                            },
                            clockText({ "width": "100%", "textAlign": "center", "fontSize": "28dp", "paddingBottom": "8dp" }),
                            {
                                "items": [
                                    {
                                        "item": [
                                            {
                                                "text": mainText.replaceAll("\n", "<br>"),
                                                "textAlign": "center",
                                                "type": "Text"
                                            }
                                        ],
                                        "type": "ScrollView",
                                        "height": "100%",
                                        "width": "100%"
                                    }
                                ],
                                "wrap": "wrap",
                                "grow": 1,
                                "type": "Container",
                                "height": "200dp",
                                "width": "100%",
                                "paddingLeft": "16dp",
                                "paddingRight": "16dp",
                            },
                            {
                                "type": "AlexaFooter",
                                "hintText": hint
                            }
                        ]
                    }
                ]
            }
        };
    },

    /** Title, a short line of text, and the stops as big rows to tap. */
    buildChoicesDocument(title: string, subtitle: string | undefined, intro: string, choices: StopChoice[], hint: string) {
        return {
            "type": "APL",
            "version": "2024.3",
            "theme": "dark",
            "import": [{ "name": "alexa-layouts", "version": "1.7.0" }],
            "mainTemplate": {
                "parameters": ["payload"],
                "item": [{
                    "type": "Container",
                    "height": "100%",
                    "width": "100%",
                    "items": [
                        {
                            "type": "AlexaBackground",
                            "backgroundImageSource": "https://bussalamanca.s3.eu-west-1.amazonaws.com/publicimages/BusSalamancaBackground.png",
                            "backgroundBlur": false
                        },
                        {
                            "type": "AlexaHeader",
                            "headerTitle": IS_DEV + title,
                            "headerSubtitle": subtitle,
                            "headerAttributionImage": "https://m.media-amazon.com/images/I/41E21ldSofL.png",
                            "when": "${@viewportProfile != @hubRoundSmall}"
                        },
                        // A round screen cuts off its top corners: only the time fits there.
                        clockText({
                            "when": "${@viewportProfile == @hubRoundSmall}",
                            "width": "100%", "textAlign": "center", "fontSize": "28dp", "paddingTop": "48dp", "paddingBottom": "12dp"
                        }),
                        {
                            "type": "Container",
                            "when": "${@viewportProfile != @hubRoundSmall}",
                            "direction": "row",
                            "width": "100%",
                            "paddingLeft": "32dp",
                            "paddingRight": "32dp",
                            "paddingBottom": "8dp",
                            "items": [
                                { "type": "Text", "text": intro, "fontSize": "20dp", "maxLines": 3, "grow": 1, "shrink": 1 },
                                clockText({ "fontSize": "24dp", "paddingLeft": "16dp" })
                            ]
                        },
                        {
                            "type": "Sequence",
                            "grow": 1,
                            "shrink": 1,
                            "width": "100%",
                            "paddingLeft": "32dp",
                            "paddingRight": "32dp",
                            "items": choices.map(c => ({
                                "type": "TouchWrapper",
                                "onPress": [{ "type": "SendEvent", "arguments": [TOUCH_OPEN_STOP, c.id] }],
                                "item": {
                                    "type": "Frame",
                                    "background": "rgba(255,255,255,0.10)",
                                    "borderRadius": "14dp",
                                    "item": {
                                        "type": "Container",
                                        "direction": "row",
                                        "alignItems": "center",
                                        "paddingLeft": "16dp",
                                        "paddingRight": "16dp",
                                        "paddingTop": "10dp",
                                        "paddingBottom": "10dp",
                                        "items": [
                                            {
                                                "type": "Text", "text": c.id, "width": "76dp", "fontSize": "28dp",
                                                "fontWeight": "700", "color": "#FFFFFF"
                                            },
                                            {
                                                "type": "Container", "grow": 1, "shrink": 1,
                                                "items": [
                                                    { "type": "Text", "text": c.label, "fontSize": "22dp", "color": "#FFFFFF", "maxLines": 1 },
                                                    ...(c.detail ? [{ "type": "Text", "text": c.detail, "fontSize": "16dp", "color": "#9CA3AF", "maxLines": 1 }] : [])
                                                ]
                                            },
                                            { "type": "Text", "text": "›", "fontSize": "34dp", "color": "#9CA3AF" }
                                        ]
                                    }
                                }
                            })).flatMap((row, i) => i ? [{ "type": "Container", "height": "10dp" }, row] : [row])
                        },
                        {
                            "type": "AlexaFooter",
                            "hintText": hint,
                            "when": "${@viewportProfile != @hubRoundSmall}"
                        }
                    ]
                }]
            }
        };
    },

    /**
     * Builds a text response: speech + StandardCard (+ APL document when the device supports it).
     * - reprompt   → keeps the session open and asks again if the user stays silent.
     * - endSession → explicitly closes the session (default when no reprompt is given).
     * Alexa+ is strict about sessions left half-open, so we always make the intent explicit.
     */
    cardForText(handlerInput: HandlerInput, {
        title, subtitle, mainText, hint, reprompt, endSession, choices, screenText
    }: {
        title: string, subtitle?: string, mainText: string, hint: string, reprompt?: string, endSession?: boolean,
        /** Stops to tap, on a screen; the speech still lists them for everyone else. */
        choices?: StopChoice[],
        /** Shorter text above the choices; the speech already names every stop. */
        screenText?: string,
    }): Response {
        const text = plainText(mainText);
        const cardDocument = choices?.length
            ? this.buildChoicesDocument(title, subtitle, plainText(screenText ?? mainText), choices, hint)
            : this.buildCardTextDocument(title, subtitle, text, hint);

        if (Alexa.getSupportedInterfaces(handlerInput.requestEnvelope)['Alexa.Presentation.APL']) {
            handlerInput.responseBuilder.addDirective({
                type: 'Alexa.Presentation.APL.RenderDocument',
                token: APL_TOKEN_CARD,
                document: cardDocument
            });
        }

        const builder = handlerInput.responseBuilder
            .speak(mainText)
            .withStandardCard(
                title + (subtitle ? " - " + subtitle : ""),
                text,
                "https://m.media-amazon.com/images/I/41E21ldSofL.png",
                "https://bussalamanca.s3.eu-west-1.amazonaws.com/publicimages/BusSalamancaBackground.png",
            );

        if (reprompt && !endSession) {
            builder.reprompt(reprompt).withShouldEndSession(false);
        } else {
            builder.withShouldEndSession(true);
        }

        return builder.getResponse();
    }
};
