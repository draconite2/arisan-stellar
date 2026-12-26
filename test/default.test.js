import {test} from "node:test"; import assert from "node:assert/strict";
import * as StellarSdk from "@stellar/stellar-sdk";
import {summarizeRounds,assertCanPayout} from "../src/rounds.js";
import {assessDefaults,planDefaultRecovery,assertNoWinnerDefault} from "../src/default.js";
const members=[0,1,2].map(()=>StellarSdk.Keypair.random().publicKey());
const group={name:"X",escrow:StellarSdk.Keypair.random().publicKey(),members,rotation:[...members],contributionXlm:10,threshold:3};
const c=(from,round,amount="10")=>({from,to:group.escrow,amount,memo:`arisan:r${round}:contrib`,tx:"c"+round+from.slice(1,4),at:"t"});
const entries=[...members.map(m=>c(m,1)),{from:group.escrow,to:members[0],amount:"30",memo:"arisan:r1:payout",tx:"p1",at:"t"},c(members[1],2),c(members[2],2)];
test("winner disappears: detected, payout paused, refund+exclusion plan",()=>{
 const rounds=summarizeRounds(entries,group);
 const d=assessDefaults(rounds,group,{currentRound:2});
 assert.equal(d[0].member,members[0]); assert.equal(d[0].shortfallXlm,"10");
 assert.throws(()=>assertNoWinnerDefault(rounds,group,{currentRound:2}),/winner-default/);
 const plan=planDefaultRecovery(rounds,group,{currentRound:2,consents:[members[1],members[2]]});
 assert.equal(plan.payoutPaused,true); assert.equal(plan.refundCurrentRound.length,2);
 assert.deepEqual(plan.excludeFromNextCycleUntilCured,[members[0]]);
 assert.equal(plan.majorityConsent.approved,true); assert.equal(plan.collateralSlashed,false);
});
test("over-contribution anomaly blocks payout",()=>{
 const rounds=summarizeRounds([c(members[0],1,"11"),c(members[1],1),c(members[2],1)],group);
 assert.ok(rounds[0].anomalies.some(a=>/over-contributed/.test(a)));
 assert.throws(()=>assertCanPayout(rounds,group,1),/anomalies/);
});
test("non-winner late is not winner-default",()=>{
 const rounds=summarizeRounds([c(members[0],1),c(members[1],1)],group);
 assert.deepEqual(assessDefaults(rounds,group,{currentRound:1}),[]);
});
