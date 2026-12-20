import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { canonicalSkillKey, normalizeSkillToken } from '../src/services/skillTaxonomy.js';
import {
  extractSkillsFromProfile,
  extractSkillsFromText,
  findSkillSections,
} from '../src/services/skillExtraction.service.js';

describe('skill normalisation', () => {
  it('treats common aliases as the same skill', () => {
    const equivalent = [
      ['JavaScript', 'JS'],
      ['React.js', 'React'],
      ['React.js', 'ReactJS'],
      ['Node.js', 'Node'],
      ['MongoDB', 'Mongo'],
      ['Express.js', 'Express'],
      ['C#', 'C Sharp'],
      ['ASP.NET Core', '.NET Core'],
      ['PostgreSQL', 'Postgres'],
      ['Machine Learning', 'ML'],
      ['MERN Stack', 'MERN'],
      ['MERN Stack', 'mern stack'],
    ];
    for (const [left, right] of equivalent) {
      assert.equal(canonicalSkillKey(left), canonicalSkillKey(right), `${left} != ${right}`);
    }
  });

  it('normalises punctuation and case without merging unrelated skills', () => {
    assert.equal(normalizeSkillToken('C++'), 'c++');
    assert.equal(normalizeSkillToken('Node.js'), 'node js');
    assert.notEqual(canonicalSkillKey('Java'), canonicalSkillKey('JavaScript'));
    assert.notEqual(canonicalSkillKey('React'), canonicalSkillKey('Redux'));
  });
});

describe('skill extraction from CV text', () => {
  it('finds skills under several heading variants', () => {
    const text = `TECHNICAL SKILLS\nJavaScript, React.js, MongoDB\n\nCORE COMPETENCIES\nLeadership, Communication`;
    const sections = findSkillSections(text);
    assert.deepEqual(sections.map((section) => section.heading), [
      'TECHNICAL SKILLS',
      'CORE COMPETENCIES',
    ]);
    const labels = extractSkillsFromText(text).labels;
    for (const skill of ['JavaScript', 'React.js', 'MongoDB', 'Leadership', 'Communication']) {
      assert.ok(labels.includes(skill), `${skill} should be detected`);
    }
  });

  it('detects skills mentioned in experience, projects and summaries', () => {
    const text = [
      'SUMMARY',
      'Full-stack developer experienced with PostgreSQL and Docker.',
      'EXPERIENCE',
      'Built APIs using Express.js and Redis.',
      'PROJECTS',
      'Chat app created with Socket.io alternatives and React Native.',
    ].join('\n');
    const labels = extractSkillsFromText(text).labels;
    for (const skill of ['PostgreSQL', 'Docker', 'Express.js', 'Redis', 'React Native']) {
      assert.ok(labels.includes(skill), `${skill} should be detected outside a Skills section`);
    }
  });

  it('recognises abbreviations and does not extract random words', () => {
    const text = 'I used JS with Mongo and Node, studied ML and C#, then wrote a quick brown fox story.';
    const labels = extractSkillsFromText(text).labels;
    assert.ok(labels.includes('JavaScript'));
    assert.ok(labels.includes('MongoDB'));
    assert.ok(labels.includes('Node.js'));
    assert.ok(labels.includes('Machine Learning'));
    assert.ok(labels.includes('C#'));
    assert.equal(labels.includes('Fox'), false);
    assert.equal(labels.includes('Quick'), false);
  });

  it('treats MERN, MERN stack and its four technologies as one skill', () => {
    const stack = extractSkillsFromText('MERN');
    assert.ok(stack.labels.includes('MERN Stack'));

    const components = extractSkillsFromText('MongoDB, React.js, Express.js, Node.js').labels;
    for (const skill of ['MongoDB', 'React.js', 'Express.js', 'Node.js', 'MERN Stack']) {
      assert.ok(components.includes(skill), `${skill} should be detected`);
    }

    const office = extractSkillsFromText('word excel power point').labels;
    for (const skill of ['Microsoft Word', 'Microsoft Excel', 'Microsoft PowerPoint']) {
      assert.ok(office.includes(skill), `${skill} should be detected`);
    }
  });

  it('does not invent JavaScript from React.js or other * js names', () => {
    const labels = extractSkillsFromText('MongoDB, React.js, Express.js, Node.js').labels;
    assert.equal(labels.includes('JavaScript'), false);
    assert.ok(extractSkillsFromText('I used JS with React').labels.includes('JavaScript'));
  });

  it('does not treat generic prose as a soft skill', () => {
    const withoutContext = extractSkillsFromText('We built a job recruitment platform for recruiters.').labels;
    assert.equal(withoutContext.includes('Recruitment'), false);
    const withContext = extractSkillsFromText('TECHNICAL SKILLS\nRecruitment, Communication').labels;
    assert.ok(withContext.includes('Recruitment'));
    assert.ok(withContext.includes('Communication'));
  });

  it('normalises manually entered profile skills', () => {
    const skills = extractSkillsFromProfile(['JS', 'react', 'Mongo', 'JS']);
    assert.deepEqual(skills.map((skill) => skill.name), ['JavaScript', 'React.js', 'MongoDB']);
  });
});
