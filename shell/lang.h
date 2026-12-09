/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS's own screens in the user's language: the phone says which (link v2's LANG: 0 English,
 * 1 Italian, 2 Spanish, 3 French, 4 German, 5 Portuguese); the firmware keeps it across restarts.
 * The screens are written in English; `tr` gives the words in the language set, or the English.
 */
#ifndef GLYPHOS_LANG_H_
#define GLYPHOS_LANG_H_
#include <stdbool.h>
#include <stdint.h>

#define LANG_COUNT 6
extern uint8_t shell_lang;

const char *tr(const char *en);
/* `word` is `en` in one of the languages (an app's name, as the phone sent it). */
bool tr_any(const char *word, const char *en);

#endif
