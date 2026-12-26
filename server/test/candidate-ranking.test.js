import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  RANKING_ENGINE_VERSION,
  analyzeResumeForRanking,
  calculateSkillMatch,
  compareRankedApplications,
  jobSkillsHash,
  rankApplication,
  scoreRelevance,
} from '../src/services/candidateRanking.service.js';

describe('job requirement matching', () => {
  it('matches aliases and reports exact matched/missing requirements', () => {
    const result = calculateSkillMatch(
      ['JavaScript', 'React.js', 'Node.js', 'MongoDB', 'Express.js'],
      ['JavaScript', 'React', 'Node', 'MongoDB', 'HTML', 'CSS', 'Git']
    );
    assert.equal(result.score, 80);
    assert.deepEqual(result.matchedSkills, ['JavaScript', 'React.js', 'Node.js', 'MongoDB']);
    assert.deepEqual(result.missingSkills, ['Express.js']);
    assert.equal(result.matchedCount, 4);
    assert.equal(result.requiredCount, 5);
  });

  it('avoids duplicate counting and handles jobs without required skills', () => {
    const duplicates = calculateSkillMatch(
      ['React.js', 'React', 'reactjs'],
      ['React', 'react.js', 'JS']
    );
    assert.equal(duplicates.requiredCount, 1);
    assert.equal(duplicates.score, 100);

    const empty = calculateSkillMatch([], ['Python']);
    assert.equal(empty.score, 100);
    assert.equal(empty.requiredCount, 0);
    assert.deepEqual(empty.matchedSkills, []);
  });

  it('treats MERN Stack and its components as interchangeable', () => {
    const components = ['MongoDB', 'React.js', 'Express.js', 'Node.js'];

    assert.equal(calculateSkillMatch(['MERN Stack'], ['MERN']).score, 100);
    assert.equal(calculateSkillMatch(['MERN Stack'], components).score, 100);
    assert.equal(calculateSkillMatch(components, ['MERN']).score, 100);
    assert.equal(calculateSkillMatch(['MongoDB'], ['MERN']).score, 100);
    assert.equal(calculateSkillMatch(['MERN Stack'], ['MongoDB']).score, 0);
  });

  it('splits a single profile phrase into canonical skills', () => {
    const result = calculateSkillMatch(
      ['Microsoft Word', 'Microsoft Excel', 'Microsoft PowerPoint'],
      ['word excel power point']
    );
    assert.equal(result.score, 100);
    assert.deepEqual(result.matchedSkills, [
      'Microsoft Word',
      'Microsoft Excel',
      'Microsoft PowerPoint',
    ]);
  });

  it('does not let unrelated skills increase the score', () => {
    const result = calculateSkillMatch(['Python', 'Django'], ['JavaScript', 'React', 'Git']);
    assert.equal(result.score, 0);
  });
});

describe('weighted candidate ranking', () => {
  const job = { title: 'MERN Developer', skills: ['JavaScript', 'React.js', 'Node.js', 'MongoDB'] };

  it('uses configurable 50/20/10/10 weights plus 10% AI semantic relevance when available', () => {
    const result = rankApplication({
      job,
      candidateSkills: ['JavaScript', 'React.js', 'Node.js', 'MongoDB'],
      profile: {
        experience: [{ role: 'Developer', description: 'Built React and Node.js services' }],
        education: [{ degree: 'BSc', field: 'Computer Science', school: 'Dhaka University' }],
        projects: [{ name: 'Store', description: 'Built with MongoDB' }],
      },
      aiMatch: {
        status: 'ok',
        semanticRelevanceScore: 80,
        semanticRationale: 'Strong full-stack web experience',
      },
    });
    assert.equal(result.overall, 88);
    const byKey = Object.fromEntries(result.breakdown.map((item) => [item.key, item]));
    assert.equal(byKey.skills.contribution, 50);
    assert.equal(byKey.experience.contribution, 20);
    assert.equal(byKey.education.contribution, 0);
    assert.equal(byKey.projects.contribution, 10);
    assert.equal(byKey.semantic.contribution, 8);
    assert.match(result.explanation, /Overall score: 88%/);
  });

  it('renormalises the 50/20/10/10 components when AI semantic relevance is unavailable', () => {
    const result = rankApplication({
      job,
      candidateSkills: ['JavaScript', 'React.js', 'Node.js', 'MongoDB'],
      profile: {
        experience: [{ role: 'Developer', description: 'Built React and Node.js services' }],
        projects: [{ name: 'Store', description: 'Built with MongoDB' }],
      },
    });
    assert.equal(result.overall, 100);
    const byKey = Object.fromEntries(result.breakdown.map((item) => [item.key, item]));
    assert.equal(byKey.skills.contribution, 62.5);
    assert.equal(byKey.experience.contribution, 25);
    assert.equal(byKey.projects.contribution, 12.5);
    assert.equal(byKey.semantic, undefined);
    assert.match(result.explanation, /Overall score: 100%/);
  });

  it('renormalises available components instead of penalising missing data', () => {
    const result = rankApplication({
      job,
      candidateSkills: ['JavaScript', 'React', 'Node', 'Mongo'],
      profile: {},
    });
    assert.equal(result.overall, 100);
    assert.equal(result.breakdown.length, 1);
    assert.equal(result.breakdown[0].effectiveWeight, 100);
    assert.equal(result.relevantExperience, null);
    assert.equal(result.relevantProjects, null);
  });

  it('exposes relevant experience and projects separately', () => {
    const result = rankApplication({
      job,
      candidateSkills: ['Python'],
      profile: {
        experience: [
          { role: 'Intern', description: 'Used MongoDB' },
          { role: 'Cashier', description: 'Handled payments' },
        ],
        projects: [{ name: 'API', description: 'Node.js service' }],
      },
    });
    assert.equal(result.relevantExperience.score, 50);
    assert.equal(result.relevantProjects.score, 100);
    assert.equal(result.skillMatch.score, 0);
    assert.ok(result.overall > 0);
  });

  it('scores relevance from education when job-related', () => {
    const relevance = scoreRelevance(
      [{ degree: 'BSc', field: 'Computer Science', school: 'MongoDB University' }],
      ['mongodb']
    );
    assert.equal(relevance.score, 100);
  });

  it('sorts equal scores deterministically without using names', () => {
    const a = { _id: 'b', matchScore: 80, ranking: { overall: 80, skillMatch: { matchedCount: 2 } } };
    const b = { _id: 'a', matchScore: 80, ranking: { overall: 80, skillMatch: { matchedCount: 2 } } };
    const c = { _id: 'c', matchScore: 80, ranking: { overall: 80, skillMatch: { matchedCount: 3 } } };
    const sorted = [a, b, c].sort(compareRankedApplications);
    assert.deepEqual(sorted.map((item) => item._id), ['c', 'a', 'b']);
  });

  it('changes the cache hash when job requirements change', () => {
    const before = jobSkillsHash(job);
    const after = jobSkillsHash({ ...job, skills: [...job.skills, 'Git'] });
    assert.notEqual(before, after);
  });

  it('invalidates cached extraction written by an older engine version', async () => {
    const stale = {
      status: 'ok',
      skills: ['React.js'],
      extractedAt: new Date(),
      charCount: 500,
    };
    const outcome = await analyzeResumeForRanking({
      resume: { analysis: stale, skills: ['React.js'] },
      resumeUrl: '',
    });
    assert.equal(outcome.extractedNow, true);
    assert.equal(outcome.analysis.version, RANKING_ENGINE_VERSION);
  });
});
