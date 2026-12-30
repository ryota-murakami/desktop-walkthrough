import Foundation

/// Check the reviewed inventory independently from the rows and the generated text.
func navigationTests(_ report: TestReport) {
    func verify(_ surface: NavigationSurface, _ expected: String, _ expect: inout Expectation) {
        // Act
        let rows = NavigationRule.states(surface)
        // Assert
        expect.equal(rows.map(\.id), expected.split(separator: " ").map(String.init), "reviewed states")
        expect.equal(rows.filter { !$0.place.isComplete || !$0.next.isComplete }.map(\.id), [], "states without both answers")
    }

    // Value: protects=Status bar Navigation; fails_when=a state loses its place or next move; no_claim=rendering
    report.test("U448", "every Status bar state gives its place and next move") { expect in
        verify(.bar, "starting narration flow aged wholeLine askOpen waitUserOpen answered paused chatQuestion stopped stopPending typing draftWaiting draftLeft sending delivered late notSent retrying restored keptDraft dialogFailed layoutApplied layoutTurnedOff layoutRestoreFailed noteClosedNotice waitingIdle preparedStep performing caption preparing compactPreparing other thinking skillUpdating waiting answerPreparing answerArrived", &expect)
        expect.equal(Activity.allCases.map { $0 == .skill ? "skillUpdating" : $0.rawValue }.filter { id in
            !NavigationRule.states(.bar).contains { $0.id == id }
        }, [], "unmapped Activity")
        expect.equal(BarMode.allCases.map(\.rawValue).sorted(), ["running", "stopped", "typing"], "bar modes")
        expect.equal(DraftHold.allCases, [.none, .typing, .waiting, .left], "Draft holds")
        expect.equal(LayoutNotice.restored(failures: ["hud-width"]).line, "前の配置に戻せませんでした（hud-width）。Settings card → Layout からもう一度 解除 できます", "failed restore")
        expect.equal(NavigationRule.retrying("次へ"), "「次へ」を送れませんでした。自動で再送します", "a saved answer needs no press")
        expect.equal(NavigationRule.waitingIdle(nil), "エージェントは待機中です。Mirror からメッセージを送れます", "shortcut off")
        expect.equal(NavigationRule.draftLeft("⌘K"), "・Mirror に Draft があります（⌘K）", "custom shortcut")
        expect.equal(NavigationRule.notSent("12345678901234"), "「123456789012…」を送れませんでした。もう一度押してください", "bounded label")
    }
    // Value: protects=Explainer Navigation; fails_when=a state loses its place or next move; no_claim=rendering
    report.test("U449", "every Explainer state gives its place and next move") { expect in
        verify(.explainer, "none loading page last single allRead renderError renderErrorLast librariesMissing librariesMissingLast stacked selected explainSending explainWriting closed coveredByApp cleared celebrate", &expect)
        expect.equal(NavigationRule.backToPage("1. Cart の合計を出すまでに total() が呼ぶ関数と値"), "‹ 1. Cart の合計を出すまでに total() が… に戻る", "the way back to a page with a long title")
        // The last page and the only page have no next page: their fallback states name the panel's close button,
        // which is enabled on every page (issue 177)
        let rows = NavigationRule.states(.explainer)
        for id in ["renderErrorLast", "librariesMissingLast"] {
            expect.equal(rows.first { $0.id == id }?.next.text, "xmark (Explainer を閉じる)", "the next move of \(id)")
        }
    }
    // Value: protects=Note Navigation; fails_when=a state loses its place or next move; no_claim=rendering
    report.test("U450", "every Note state gives its place and next move") { expect in
        verify(.note, "shown stepper stepperEarlier stepperSelectionElsewhere stepperFolded stepperExpanded folded understood cut codeLink editorLocationUnconfirmed editorFileOfAnotherVersion editorFileUnconfirmed codeLinkUnverified", &expect)
    }
    // Value: protects=Dialog Navigation; fails_when=a state loses its place or next move; no_claim=rendering
    report.test("U451", "every Dialog state gives its place and next move") { expect in
        verify(.dialog, "question userStep reading readingStep feedbackPressed outOfSight notified timedOut waiterGone answered withdrawnByStop", &expect)
    }
    // Value: protects=Mirror Navigation; fails_when=a state loses its place or next move; no_claim=rendering
    report.test("U452", "every Mirror state gives its place and next move") { expect in
        verify(.mirror, "empty draft scrolledUp working waiting notConnected prompt sending preparing writing there emptyAnswer stopped failed lost unread pager closed", &expect)
    }
    // Value: protects=Code preview Navigation; fails_when=a state loses its place or next move; no_claim=rendering
    report.test("U453", "every Code preview state gives its place and next move") { expect in
        verify(.preview, "none loading ready editor pinned notice loadFailed", &expect)
        expect.equal(CodePreviewPageState.allCases, [.none, .loading, .ready, .failed], "load states")
    }
    // Value: protects=Key display Navigation; fails_when=a state loses its place or next move; no_claim=rendering
    report.test("U454", "every Key display state gives its place and next move") { expect in
        verify(.keys, "showing", &expect)
    }
    // Value: protects=Annotation Navigation; fails_when=a state loses its place or next move; no_claim=rendering
    report.test("U627", "every Annotation state gives its place and next move") { expect in
        verify(.annotation, "writing written noPlace", &expect)
    }
    // Value: protects=Question field Navigation; fails_when=a state loses its place or next move; no_claim=rendering
    report.test("U635", "every Question field state gives its place and next move") { expect in
        verify(.question, "open waits sent slow looking handed failed", &expect)
    }
    // Value: protects=issue 323, the microphone's Navigation; fails_when=a state loses its place or next move; no_claim=rendering
    report.test("U668", "every state of the microphone and of a spoken question gives its place and next move") { expect in
        verify(.microphone, "off listening resting spoken mutedByUser mutedByRecording notAllowed failed stopped notPressed", &expect)
    }
    // Value: protects=menu bar item Navigation; fails_when=a state loses its place or next move; no_claim=rendering
    report.test("U455", "every menu bar item state gives its place and next move") { expect in
        verify(.menu, "statusRow menu stopped hidden", &expect)
    }
    // Value: protects=the manual against drift; fails_when=rows or markers change outside the writer; no_claim=layout
    report.test("U456", "references/hud.md contains the current eleven Navigation tables") { expect in
        // Arrange
        let doc = try? String(contentsOfFile: "references/hud.md", encoding: .utf8)
        // Act
        let tables = NavigationRule.tables()
        // Assert
        expect.equal(NavigationSurface.allCases.count, 11, "number of checked surfaces")
        expect.equal(doc?.components(separatedBy: "<!-- navigation: generated -->").count, 2, "one generated section")
        expect.equal(doc?.contains(tables), true, "run scripts/hud-unit --write-navigation")
    }
}
