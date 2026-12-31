import { SkillBuilders } from 'ask-sdk-core';
import { Handlers } from './handlers/index.js';
import type { IStorageService } from './services/StorageService.js';

/**
 * Optional: restrict requests to this skill id. Set ALEXA_SKILL_ID=amzn1.ask.skill.xxxx in the
 * environment to reject requests coming from any other skill (recommended in production).
 */
const skillId = process.env.ALEXA_SKILL_ID;

/** The skill, over the given storage (SQLite in production, memory in the tests). */
export function createSkill(storageService: IStorageService) {
    const handlers = new Handlers(storageService);
    let builder = SkillBuilders.custom()
        .addRequestInterceptors(handlers.LoggingRequestInterceptor, handlers.WidgetDeviceInterceptor)
        .addResponseInterceptors(handlers.RememberSpeechResponseInterceptor)
        .addRequestHandlers(
            // Name-free / Alexa+ routing support — must run before everything else
            handlers.CanFulfillIntentRequestHandler,
            handlers.LaunchRequestHandler,
            handlers.CheckStopIntentHandler,
            handlers.CheckAnyStopIntentHandler,
            handlers.CheckLineIntentHandler,
            handlers.CheckMyStopIntentHandler,
            handlers.ListFavoritesIntentHandler,
            handlers.NearbyStopsIntentHandler,
            handlers.SearchStreetIntentHandler,
            handlers.ShowMapIntentHandler,
            // Live map refresh (APL UserEvent from the Echo Show)
            handlers.MapTickHandler,
            handlers.TouchHandler,
            handlers.AddStopIntentHandler,
            handlers.SaveThisStopIntentHandler,
            handlers.StopNumberOnlyIntentHandler,
            handlers.HelpIntentHandler,
            handlers.RepeatIntentHandler,
            handlers.YesNoIntentHandler,
            handlers.FallbackIntentHandler,
            handlers.CancelAndStopIntentHandler,
            handlers.SessionEndedRequestHandler,
            handlers.ExceptionEncounteredHandler,
            // Echo Show widget lifecycle — arrives outside any conversation
            handlers.WidgetInstalledHandler,
            handlers.WidgetRemovedHandler,
            handlers.WidgetErrorHandler,
            // Catch-all for any IntentRequest not listed above (keep last)
            handlers.UnknownIntentHandler,
        )
        .addErrorHandlers(handlers.ErrorHandler);

    if (skillId) {
        builder = builder.withSkillId(skillId);
    }

    return builder.create();
}
