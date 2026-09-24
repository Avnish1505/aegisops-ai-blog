---
layout: home
title: AegisOps AI Engineering Blog
description: "Notes from building AegisOps, a research platform that turns flood reports into solver-backed response plans that a person approves."
---
# Notes from building AegisOps

<p class="intro">AegisOps is a research platform, not an emergency system. It reads field reports from a fictional flood exercise in Lucknow, plans a response with a solver, re-checks every number, and waits for a person to approve. These posts record how it got there, including the parts that did not work.</p>

<div class="post-list">
{%- for post in site.posts %}
<article class="post-card{% if post.archived %} is-archived{% endif %}">
<p class="post-meta"><time datetime="{{ post.date | date_to_xmlschema }}">{{ post.date | date: "%-d %B %Y" }}</time>{% if post.archived %}<span class="tag">Archived</span>{% endif %}</p>
<h2><a href="{{ post.url | relative_url }}">{{ post.title }}</a></h2>
<p>{{ post.description }}</p>
</article>
{%- endfor %}
</div>
