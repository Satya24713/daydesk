package dev.satya.secondbrain;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import static org.junit.Assert.*;

public class AutonomyPolicyAndPhase1Test {

    @Test
    public void userExplicitApprovalOverrideDetectsEnglishAndHinglish() {
        assertTrue(AutonomyPolicy.userExplicitlyAskedForApproval("Add a task but ask me before applying"));
        assertTrue(AutonomyPolicy.userExplicitlyAskedForApproval("Update my notes, pehle puchna"));
        assertTrue(AutonomyPolicy.userExplicitlyAskedForApproval("Please confirm before applying changes"));
        assertFalse(AutonomyPolicy.userExplicitlyAskedForApproval("Add a birthday reminder for Mom on Aug 14"));
    }

    @Test
    public void autonomyPolicyEnforcesCategoryLocksAndReplaceSafety() throws Exception {
        JSONObject policy = AutonomyPolicy.defaultPolicy();
        policy.put("brain", true);
        policy.put("reminders", true);

        JSONArray remActions = new JSONArray().put(new JSONObject().put("type", "reminder"));
        assertTrue(AutonomyPolicy.canAutoApply(policy, remActions, false, "Remind me of Mom's birthday"));
        assertFalse(AutonomyPolicy.canAutoApply(policy, remActions, true, "Remind me of Mom's birthday"));
        assertFalse(AutonomyPolicy.canAutoApply(policy, remActions, false, "Remind me, ask me before applying"));

        // Mixed plan with disabled category (tasks=false) must require approval
        JSONArray mixed = new JSONArray()
                .put(new JSONObject().put("type", "reminder"))
                .put(new JSONObject().put("type", "task"));
        assertFalse(AutonomyPolicy.canAutoApply(policy, mixed, false, "Add both"));

        // Full-content Brain replace must always require approval
        JSONArray replaceBrain = new JSONArray().put(new JSONObject()
                .put("type", "memory_update")
                .put("id", "m1")
                .put("mode", "replace")
                .put("content", "# Full rewrite"));
        assertFalse(AutonomyPolicy.canAutoApply(policy, replaceBrain, false, "Update my note"));

        // Patch Brain update is allowed when brain=true
        JSONArray patchBrain = new JSONArray().put(new JSONObject()
                .put("type", "memory_update")
                .put("id", "m1")
                .put("mode", "patch")
                .put("old_string", "a")
                .put("new_string", "b"));
        assertTrue(AutonomyPolicy.canAutoApply(policy, patchBrain, false, "Patch my note"));

        // Delete blocked when auto_delete=false, allowed when auto_delete=true
        JSONArray delRem = new JSONArray().put(new JSONObject().put("type", "reminder_delete").put("id", "r1"));
        assertFalse(AutonomyPolicy.canAutoApply(policy, delRem, false, "Delete that reminder"));
        policy.put("auto_delete", true);
        assertTrue(AutonomyPolicy.canAutoApply(policy, delRem, false, "Delete that reminder"));
    }

    @Test
    public void nativeToolValidationSupportsRemindersQueryAndRequireApproval() throws Exception {
        NativeToolValidation.ValidationResult rq = NativeToolValidation.validate(
                "reminders_query",
                new JSONObject().put("section", "Birthdays").put("query", "Mom"));
        assertTrue(rq.ok);
        assertEquals("Birthdays", rq.section);
        assertEquals("Mom", rq.query);

        NativeToolValidation.ValidationResult prop = NativeToolValidation.validate(
                "propose_workspace_changes",
                new JSONObject()
                        .put("require_approval", true)
                        .put("actions", new JSONArray().put(new JSONObject()
                                .put("type", "reminder")
                                .put("section", "Birthdays")
                                .put("title", "Mom's Birthday")
                                .put("next_trigger_at", "2026-08-14T09:00")
                                .put("repeat_rule", "yearly"))));
        assertTrue(prop.ok);
        assertTrue(prop.requireApproval);
        assertEquals(1, prop.actions.length());
    }

    @Test
    public void assistantValidationAcceptsBrainSolutionArea() throws Exception {
        JSONArray actions = AssistantValidation.actions(
                new JSONArray().put(new JSONObject()
                        .put("type", "memory")
                        .put("filename", "gradle-fix.md")
                        .put("title", "Gradle Fix")
                        .put("area", "solution")
                        .put("content", "# Fix\nUse cached Gradle.")),
                "Asia/Kolkata");
        assertEquals(1, actions.length());
        assertEquals("solution", actions.getJSONObject(0).getString("area"));
    }
}
