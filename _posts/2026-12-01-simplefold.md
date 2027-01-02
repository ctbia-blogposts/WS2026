---
layout: seminar
seminar: true
order: 10
title: "SimpleFold: The bitter lesson all over again?"
research_category: Protein Folding
hook: Why a plain transformer can fold proteins—and why it still learns from AlphaFold
description: SimpleFold approaches protein folding as a generative problem using Flow Matching. It uses only regular transformer blocks but still learns from the specialized components other models use through its training data. 
student_author: Alexander Sideridis Mahns
supervisor: Gabriel Macias de Oliveira
affiliation: Heinrich Heine University Düsseldorf
status: draft
venue: ICLR
paper_year: 2026
paper_url: https://arxiv.org/abs/2509.18480
paper_title: "SimpleFold: Folding Proteins is Simpler than You Think"
paper_authors: [Wang et al.]
# code_url:
# project_url:
bibliography: simpleFold.bib
tikzjax: true
mermaid:
  enabled: true
  zoomable: false
toc:
  - name: Motivation
  - name: Background
  - name: Core Idea
  - name: SimpleFold in Detail
  - name: Results
  - name: Limitations
  - name: Takeaways
at_a_glance:
  problem: "SOTA protein folding models rely on hand-designed, compute-heavy components and it is unclear whether these modules are really needed"
  key_idea: "Treat protein folding as a generative problem and train a model with general-purpose transformers and flow matching, scaled up to 3B parameters."
  why_it_matters: "SimpleFold gets close to AlphaFold2 without its hand-designed components, but still falls behind on the harder of the two main benchmarks. This means that SimpleFold so far only partly confirms Sutton's Bitter Lesson."
---

## Motivation
Proteins are chains of amino acids and the respective arrangement of these amino acids determines the 3D structure a protein folds into. This structure then largely decides what function
the protein possesses <d-cite key="dill_protein-folding_2012"></d-cite>. Many medications work by binding to a specific protein, which is only possible because of its structure. Up until recently, however,
it was an expensive and difficult task to exactly determine the 3D structure of a protein.

{% comment %}
{% capture protein_labels %}<span class="mol-label" data-at="ligand" data-color="--mol-ligand">Imatinib</span>{% endcapture %}
{% include seminar/molecule.liquid src="/assets/img/simplefold/2hyy-assembly1.cif" alt="Ribbon model of the human Abl kinase domain with the drug imatinib bound in a pocket of the protein" style="cartoon,spacefill:ligand" content=protein_labels caption="**Figure 1 · A protein and its drug.** A chain of 273 amino acids folds into a specific 3D shape: helices in the accent color, strands in amber, loops in gray. The cancer drug imatinib (green) fits into a pocket of this shape. Drag to rotate. Experimental structure of the human Abl kinase domain, PDB entry 2HYY. <d-cite key='Cowan-Jacob:ba5102'></d-cite>" %}
{% endcomment %}

With the release of AlphaFold2 in 2021 everything changed. It made accurate structure predictions a lot easier and therefore drastically increased the number of proteins for which we have a reliable predicted structure. It relies on hand-designed, compute-heavy components such as multiple sequence alignments, pair representations and triangular updates <d-cite key="jumper_highly_2021"></d-cite>. All these components contain domain knowledge in the form of our understanding of how proteins fold. SimpleFold asks whether these components were ever necessary. This reminds of Sutton's Bitter Lesson that in the long run, general methods that scale with compute beat methods built on human domain knowledge<d-cite key="sutton_bitter_2019"></d-cite>. So is Protein Folding the next example?


{% include seminar/paper-at-a-glance.liquid %}

## Background

### What is Flow Matching? 
Flow Matching at its core is a method for generative modeling similar to diffusion models you might know from text to image generation. We train a neural network to transform a known distribution (e.g. a Gaussian) into the distribution we want to sample from. The problem is we don't know this distribution, but we do have data points from this distribution: our training data! 

Imagine two points in a 1D space, $ x_0= 2$ and $x_1 = 6$. $x_0$ is our random starting point sampled from our known distribution and $x_1$ is a data point from our target distribution. We call $x_0$ noise, because it contains no information about the data. So what would be the simplest way to go from $x_0 \text{ to } x_1$? A straight line:

$$x_t = t\,x_1 + (1-t) \, x_0 $$

$t$ describes the time that passed on our way from $x_0 \text{ to } x_1 $ with $t\in[0,1]$. That means at $t=0$ we are at our starting point, at $t=1$ we arrived at our destination $x_1$ and at $t=0.5$ we are at $x_{0.5} = 4$ so exactly in the middle of the line. Now it might be interesting to know how fast we move on that line towards our destination:

$$\frac{d}{dt}x_t = x_1 - x_0 $$

For our example, this gives a velocity of $v = 6 - 2 = 4$.

So what do we need a neural network for? The reason is we can only compute the velocity like this if we know our target $x_1$. When we want to generate new data, we only have our random starting point $x_0$ and no target. Here comes the neural network into play. We train a network $v_\theta (x_t,t)$ so that it predicts a velocity at any point $x_t$ at any time $t$. This is what's called a vector field. If we now let this vector field move our starting point $x_0$ through time and space we arrive at a new, based on our training data, plausible data point. This movement is called the "flow" that Flow Matching is named after<d-cite key="lipman_flow_2023"></d-cite>.

However during training we know the target $x_1$ which turns this into a simple regression problem. We take a data point $x_1$, a random time $t$ and sample our noise $x_0$, to compute $x_t$ using the formula from above. We plug $x_t$ and $t$ into our network and it tries to predict the velocity. Because we know $x_0$ and $x_1$ we can compute the real velocity and compare it with the model's prediction:

$$
\mathcal{L} = \mathbb{E}_{x_0, x_1, t}\left[\,\lVert v_\theta(x_t, t) - (x_1 - x_0) \rVert^2\,\right]
$$

We minimize the average error over many random combinations of data points, noise and times. 

But there is a problem: the model only sees $x_t$ and $t$ and neither the start nor the end point. Let's add a second pair to our example from the beginning: $x_0 = -2$ and $x_1 = 10$. At $t = 0.5$, both lines pass through exactly the same point, but their velocities are very different:

| Start $x_0$ | Target $x_1$ | Position at $t=0.5$ | Velocity |
| :---------: | :----------: | :-----------------: | :------: |
|      2      |      6       |        **4**        |    4     |
|     −2      |      10      |        **4**        |    12    |

<figure class="seminar-figure">
<div class="seminar-tikz" role="img" aria-label="Position over time for two straight lines, from 2 to 6 and from minus 2 to 10. They cross at time 0.5 and position 4.">
  <script type="text/tikz">
    \begin{tikzpicture}[>=stealth,every node/.style={font=\sffamily\small}]
    \draw[->] (0,-1.2) -- (0,5.6) node[above] {position $x_t$};
    \draw[->] (0,-1.2) -- (7,-1.2) node[right] {$t$};
    \draw (0,-1.1) -- (0,-1.3) node[below] {$0$};
    \draw (3,-1.1) -- (3,-1.3) node[below] {$0.5$};
    \draw (6,-1.1) -- (6,-1.3) node[below] {$1$};
    \draw[very thick] (0,1) -- (6,3);
    \draw[very thick,dashed] (0,-1) -- (6,5);
    \fill (0,1) circle (.08) node[left] {$2$};
    \fill (0,-1) circle (.08) node[left] {$-2$};
    \fill (6,3) circle (.08) node[right] {$6$};
    \fill (6,5) circle (.08) node[right] {$10$};
    \fill (3,2) circle (.12);
    \node at (3,2.6) {$4$};
    \node at (4.9,2.2) {$v=4$};
    \node at (4,4) {$v=12$};
    \end{tikzpicture}
  </script>
</div>
<figcaption><strong>Figure 1 · Same point, different velocities.</strong> The two lines from our example cross at t = 0.5 and position 4. The slope of each line is its velocity. A network which only sees the position and time cannot determine which line it is on. Own Concept, Code generated by AI.</figcaption>
</figure>
Due to the nature of the mean squared error (MSE) the model learns to predict the average velocity at $x_t$ and $t$, so in this example it would predict $v=8$. If we follow this velocity in one big step, we land at $4 + 0.5 \cdot 8 = 8$, right between the two targets and not at a real data point.

The solution is to take many small steps starting from $t=0$ (our random noise) and ask the network after each one for the updated velocity:

$$x_{t+\Delta t} = x_t + \Delta t \cdot v_\theta(x_t, t)$$

At the beginning, both targets are still possible, so the predicted velocity is a compromise between both. But with every step, one of them becomes more likely and the velocity points more and more clearly towards it. In the end, we arrive at $6$ or $10$, and not somewhere in between.
<aside class="seminar-sidenote" aria-label="Symmetry edge case">
<p><strong>What if we do land right at $(4, 0.5)$ even with small steps?</strong> With a symmetric Gaussian distribution, only the starting point $x_0 = 0$ would end up at $8$. But the distribution is continuous, so sampling $x_0 = 0$ has probability zero.</p>
</aside>
#### Try different number of steps
Consider this 2D data set in the shape of two moons. By changing the number of steps you can see how much the result changes. 
<figure class="seminar-figure" id="fm-flow2d">
<style>
#fm-flow2d svg { display: block; width: 100%; height: auto; cursor: crosshair; color: var(--global-text-color, #222); border: 1px solid var(--global-divider-color, #ccc); border-radius: 6px; }
#fm-flow2d .fm-controls { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem 1rem; margin-bottom: .75rem; font-size: .9rem; }
#fm-flow2d .fm-controls label { display: flex; align-items: center; gap: .5rem; margin: 0; }
#fm-flow2d .fm-time { flex: 1 1 14rem; }
#fm-flow2d .fm-time input { flex: 1; min-width: 6rem; }
#fm-flow2d button, #fm-flow2d select { font: inherit; color: inherit; background: var(--global-bg-color, #fff); border: 1px solid currentColor; border-radius: 4px; padding: .3rem .7rem; }
#fm-flow2d button { min-width: 4.5rem; cursor: pointer; }
#fm-flow2d output { font-variant-numeric: tabular-nums; min-width: 11rem; }
#fm-flow2d [data-fm="hero"], #fm-flow2d [data-fm="stops"] { fill: #d1495b; }
#fm-flow2d [data-fm="trail"] { stroke: #d1495b; }
#fm-flow2d [data-fm="cloud"] { fill: #2f7fb8; }
</style>
<div class="fm-controls">
<button type="button" data-fm="play">Play</button>
<button type="button" data-fm="new">New starting point</button>
<label>Steps <select data-fm="steps"><option>1</option><option>2</option><option>5</option><option selected>20</option><option>100</option></select></label>
<label class="fm-time">Time <input type="range" data-fm="time" min="0" max="1000" value="0"></label>
<output data-fm="readout">t = 0.00, step 0 of 20</output>
</div>
<svg data-fm="plot" viewBox="0 0 720 520" role="img" aria-label="A cloud of random points follows a field of arrows and ends up on two crescent-shaped groups of data points. One highlighted point shows its path step by step.">
<path data-fm="field" fill="none" stroke="currentColor" stroke-width="1.1" opacity=".3"/>
<path data-fm="data" fill="none" stroke="currentColor" stroke-width="1.3" opacity=".5"/>
<path data-fm="cloud" opacity=".6"/>
<path data-fm="trail" fill="none" stroke-width="2.5" stroke-linejoin="round"/>
<path data-fm="stops"/>
<path data-fm="hero" stroke="#fff" stroke-width="2"/>
</svg>
<noscript><p>This figure needs JavaScript. With many steps, the random points end up on the two crescents. With a single step, all of them land on the same spot between the crescents: the average of the data.</p></noscript>
<figcaption><strong>Figure 2 · From noise to data, step by step.</strong> Crosses are data points, blue dots start as random noise, and the arrows show the current velocity field. The large red dot is a single sample, which leaves a small dot for every step. Choose its starting point by clicking in the plot. At step-number 1 every point ends at the average of all data points, where there is no data at all. The velocity field is computed exactly for this toy dataset, no network was trained. Own Concept, Code generated by AI.</figcaption>
</figure>
<script src="{{ '/assets/img/simplefold/flow-matching-2d.js' | relative_url }}" defer></script>
It's also worth noticing that the change from 20 to 100 steps is only marginal, although we multiplied the amount by 5.

### AlphaFold2 and its components
AlphaFold2<d-cite key="jumper_highly_2021"></d-cite> achieves remarkable performance in protein folding, so let's take a peek at some of its key components to get a better understanding of how human domain knowledge is built into the model. 

**Multiple sequence alignment (MSA):** The same protein exists often just slightly modified in many different organisms. In order to analyze these small differences, AlphaFold2 searches for such related sequences in huge databases and stacks them vertically above each other. This makes it easier to evaluate if two or more amino acids tend to change together which indicates that they are located close or even next to each other in the 3D structure.

**Pair representation:** AlphaFold2 saves a vector with information (the information from MSA included) for every pair of amino acids in the current protein. This means that for a protein with 200 amino acids it has to save $200^2 = 40{,}000$ vectors which have a higher dimension themselves. 

**Triangle updates:** These try to further improve the information saved in the pair representation table. It compares every pair of amino acids with every other possible amino acid e.g. read (A,B) and (B,C) from the pair representation table and update (A,C) with the derived information, repeat this for every amino acid B. The underlying idea is that when A is close to B and B is close to C then A and C can't be far apart.

All three components contain domain knowledge about evolution and geometry. Although they make this impressive performance possible, they also come at the cost of a lot of compute and memory, especially for long proteins.

Searching through huge protein databases for an MSA is really time-consuming. Of course, that raises the question of whether there is a shortcut.

### ESM2 and protein Language models
ESM2<d-cite key="lin_evolutionary-scale_2023"></d-cite> proposes such a shortcut. It is a transformer-based Language Model(LM) but instead of words its tokens are amino acids, but there is another important difference. In the GPT-like models each token only sees the previous tokens, but in ESM2 every token sees all other tokens so it gets information via attention of all other tokens. This makes sense for proteins because two amino acids might be far apart in the chain but close or even next to each other in 3D.

ESM2 is trained with a simple task: in an amino acid chain some amino acids get hidden and it has to guess them. To get better at guessing it has to learn similar information to what MSA provides. For each amino acid, it returns a vector of numbers (also called embedding) in which this knowledge is encoded. 

The training of ESM2 is expensive but it happens only once and after that a fast pass through the model replaces the database search for a new protein. One model that does exactly this is ESMFold<d-cite key="lin_evolutionary-scale_2023"></d-cite>: it replaces the MSA with ESM2, but keeps the pair representation and triangle updates. We will look into its performance later on.


## Core Idea

SimpleFold<d-cite key="wang_simplefold_2026"></d-cite> treats protein folding as a generative problem similar to Text-to-Image models. The authors argue that this generative approach fits protein folding better than the deterministic approach of models like AlphaFold2 because proteins are flexible: the same sequence can have different 3D structures. 

Just like in Text-to-Image models there is a prompt and an output.
{% include seminar/callout.liquid kind="idea" content="The amino acid sequence is the prompt and the 3D structure is the image. $x_1$ contains all the 3D coordinates of all atoms<d-footnote>Excluding hydrogen</d-footnote> of the protein" %}

Remember the Flow Matching model formula? For SimpleFold it almost stays the same:

$$
v_\theta (x_t,t) \rightarrow v_\theta(x_t,s,t)
$$

Here just as before $x_t$ is the position of our noise sample at time $t$, but instead of single number like before it now contains the 3D coordinates of all the atoms of all the amino acids in the protein. Every point in this high-dimensional space is one arrangement of all atoms of the protein. Most of these arrangements make no physical sense, so the flow moves us to a plausible protein structure. $s$ is now the amino acid sequence as an additional input. 

Similar to ESMFold, SimpleFold replaces MSA with ESM2. But it also doesn't use pair representation or triangle updates and relies solely on regular transformer blocks.

## SimpleFold in Detail

### The Architecture

We already know that SimpleFold uses standard transformer modules and that it uses ESM2 as a replacement for MSA. But how does the information provided by ESM2 gets into the core of the model? And how do you go from amino acids as input to the atoms and their coordinates? The answer lies within its architecture:

<figure class="seminar-figure">
<div class="seminar-tikz" role="img" aria-label="Architecture of SimpleFold. Noisy atom positions pass through the atom encoder together with their atom features (e.g. atomic type and charge) and are grouped into one token per amino acid. These are concatenated with the ESM2 output and processed by the large residue trunk. The output is then ungrouped to atoms, added to the encoder output from a skip connection, and turned into velocities by the atom decoder.">
<script type="text/tikz">
\begin{tikzpicture}[>=stealth,every node/.style={font=\sffamily\small,align=center}]
\node (x) at (0,3) {noisy atoms $x_t$\\+ atom features};
\node[draw,thick,minimum width=2.2cm,minimum height=1.1cm] (enc) at (3,3) {atom\\encoder};
\node[draw,circle,inner sep=1.5pt] (plus) at (8,3) {$+$};
\node[draw,thick,minimum width=2.2cm,minimum height=1.1cm] (dec) at (9.9,3) {atom\\decoder};
\node (v) at (12.2,3) {velocities\\$v_\theta$};
\node (s) at (-2,0) {sequence\\$s$};
\node[draw,thick,minimum width=2.2cm,minimum height=1.1cm] (esm) at (0,0) {ESM2\\(frozen)};
\node[draw,rounded corners,inner sep=4pt] (cat) at (3,0) {concat};
\node[draw,very thick,minimum width=2.8cm,minimum height=1.7cm] (trunk) at (5.7,0) {residue trunk};
\draw[->] (x) -- (enc);
\draw[->,dashed] (enc) -- node[above] {skip connection} (plus);
\draw[->] (plus) -- (dec);
\draw[->] (dec) -- (v);
\draw[->] (enc) -- node[right] {grouping} (cat);
\draw[->] (s) -- (esm);
\draw[->] (esm) -- (cat);
\draw[->] (cat) -- (trunk);
\draw[->] (trunk) -| (plus);
\node[right] at (8,1.2) {ungrouping};
\end{tikzpicture}
</script>
</div>
<figcaption><strong>Figure 3 · The SimpleFold architecture.</strong> The top row is working on the atoms, the bottom row on the amino acids. Most of the computation happens in the residue trunk. The time t, which is also an input to all three modules, is left out. ESM2 is pretrained and stays frozen, so its weights aren't changed during training. All modules are transformer-based. Own illustration, based on Figure 2 of Wang et al. <d-cite key="wang_simplefold_2026"></d-cite></figcaption>
</figure>

**Atom Encoder:** It receives the noisy atom coordinates $x_t$ and the fixed atom features (e.g. atomic type and charge) of each atom. The transformers inside use local attention, so each atom can only "influence" other atoms inside its own residue or a nearby residue. Its outputs are per atom tokens, in which the coordinates and features are encoded.

**Grouping:** The atom tokens get grouped into per residue (amino acid) tokens. This is done by average pooling, which you might know from convolutional neural networks. Each residue token then contains the average token of its atoms. There are two main reasons for that. First the information from ESM2 is encoded into per residue embeddings, so in order to combine them in the next step they need to have the same "unit". The other reason might be less obvious but probably even more important: fewer tokens mean less compute is needed in the residue trunk.

**Residue trunk:** The residue trunk receives the residue tokens concatenated with the ESM2 embeddings.Here global attention is used so every residue can "influence" every other residue. Inside, the model works out how distant parts of the chain fit together. Here is where most of the parameters and compute is spend. It outputs again per residue tokens. 

**Ungrouping:** To get back to the needed per atom tokens, we ungroup the per residue tokens. This is done by copying residue token to all of its atoms. This means that inside one residue, every atom token contains the same numbers. This is why there is a skip connection: we add the pre grouping atom tokens so each atom token becomes distinguishable again. 

<figure class="seminar-figure">
<div class="seminar-tikz" role="img" aria-label="Grouping averages the atom tokens of alanine and lysine into one residue token each. Ungrouping copies each residue token back to all of its atoms, so the copies are identical.">
<script type="text/tikz">
\begin{tikzpicture}[>=stealth,every node/.style={font=\sffamily\small}]
\foreach \n [count=\i from 0] in {N,CA,C,O,CB} \draw (\i*.8,3) rectangle +(.8,.7) node[midway] {\n};
\foreach \n [count=\i from 0] in {N,CA,C,O,CB,CG,CD,CE,NZ} \draw (5+\i*.8,3) rectangle +(.8,.7) node[midway] {\n};
\node at (2,4.1) {alanine (A)};
\node at (8.6,4.1) {lysine (K)};
\draw[very thick] (1.6,1.2) rectangle +(.8,.7) node[midway] {A};
\draw[very thick] (8.2,1.2) rectangle +(.8,.7) node[midway] {K};
\draw (0,2.95) -- (1.6,1.95) (4,2.95) -- (2.4,1.95);
\draw (5,2.95) -- (8.2,1.95) (12.2,2.95) -- (9,1.95);
\node at (2,2.55) {average};
\node at (8.6,2.55) {average};
\draw (1.6,1.15) -- (0,.15) (2.4,1.15) -- (4,.15);
\draw (8.2,1.15) -- (5,.15) (9,1.15) -- (12.2,.15);
\node at (2,.5) {copy};
\node at (8.6,.5) {copy};
\foreach \i in {0,...,4} \draw[very thick] (\i*.8,-.6) rectangle +(.8,.7) node[midway] {A};
\foreach \i in {0,...,8} \draw[very thick] (5+\i*.8,-.6) rectangle +(.8,.7) node[midway] {K};
\node[left] at (-.2,3.35) {atom tokens};
\node[left] at (-.2,1.55) {residue tokens};
\node[left] at (-.2,-.25) {atom tokens};
\end{tikzpicture}
</script>
</div>
<figcaption><strong>Figure 4 · Grouping and ungrouping.</strong> Grouping averages all atom tokens of an amino acid into a single residue token. Ungrouping then copies this token back to every atom. After that the tokens of all atoms inside the same amino acid are equal, which is why the skip connection is needed. Code generated by AI, adapted from Figure 6 of Wang et al. <d-cite key="wang_simplefold_2026"></d-cite></figcaption>
</figure>

**Atom Decoder:** It turns the atom tokens into the predicted velocity $v_\theta(x_t,s,t)$ for every atom. Just like the encoder, it uses local attention.


### Training 

#### Training Data

The training of SimpleFold consists of two stages. In pre-training the model is trained with a dataset as big as possible containing experimentally determined structures(PDB) as well as predictions by AlphaFold2 and ESMFold. The PDB data is the most accurate but it only contains 160,000 structures. The smaller models are then trained on 2M structures, while the largest 3B model is trained on 8.7M. During finetuning the quality of the training data is increased by only including PDB and a subset of high quality predictions by AlphaFold2. This makes dataset much smaller.

All structures are also randomly rotated during both training stages. This way the model learns that a rotated protein is still the same protein, in many other models this knowledge needed to be built into the architecture.

#### The two losses

The first one is the Flow Matching loss we already know, now with the sequence $s$ as additional input and divided by the number of atoms $N_a$: 

$$
\ell_{\text{FM}} = \mathbb{E}_{x_0, x_1, s, t}\left[\frac{1}{N_a}\,\lVert v_\theta(x_t, s, t) - (x_1 - x_0) \rVert^2\right]
$$

The second one is the LDDT loss. First we compute $\hat{x}(x_t)$ so the position we would end up at if we follow the current velocity from our current position all the way  to $t=1$:

$$
\hat{x}(x_t) = x_t + (1-t)\,v_\theta(x_t, s, t)
$$

Then comes the actual LDDT loss which compares $\hat{x}(x_t)$ with the real structure by looking at the distance between pairs of atoms that are close to each other<d-footnote>What counts as close is a hyperparameter</d-footnote> in the real structure and comparing that distance to the distance of the same atoms in $\hat{x}(x_t)$. It mainly improves local details.

<details class="seminar-derivation" markdown="1" id="LDDT-loss">
<summary>The LDDT-loss formula</summary>

$$
\ell_{\text{LDDT}} = \mathbb{E}_{x_0, x_1, s, t}\left[
1 - \frac{\sum_{i \neq j} \mathbf{1}(\delta_{ij} < C)\,\sigma\!\left(\lvert \delta_{ij} - \hat{\delta}_{ij}^{\,t} \rvert\right)}
{\sum_{i \neq j} \mathbf{1}(\delta_{ij} < C)}
\right]
$$

- $\delta_{ij}$ describes the distance of atoms $i$ and $j$ in the real structure, $\hat{\delta}_{ij}^{\,t}$ the distance between the same atoms in $\hat{x}(x_t)$.
- $\mathbf{1}(\delta_{ij} < C)$ is simply the indicator function which returns 1 if $\delta_{ij} < C $ is true and 0 if it is false.
- $\sigma()$ is a combination of multiple sigmoid functions, which is large for small errors and becomes smaller for bigger errors.

The "$1-$" is missing in EQ 2.3 in the paper but we assume it should be there due to the behavior of $\sigma()$.
</details>

Both losses are combined:

$$
\ell = \ell_{\text{FM}} + \alpha(t) \cdot \ell_{\text{LDDT}}
$$

$\alpha(t)$ is a weighting term which in pre-training is set to one and during the finetuning stage it gradually increases from 1($t\in[0,0.5]$) to 5($t=1$) . This makes sense because local details become more important as t approaches 1.


So how does SimpleFold fold a protein in practice ? 

### Generating a structure

First SimpleFold needs the amino acid sequence $s$ of course. It then initializes the coordinates $x_0$ as Gaussian noise. We need many steps to get to $x_1$. Such a step is computed like this:

$$
dx_t = v_\theta(x_t,s,t)dt + \frac{1}{2} w(t) \cdot s_\theta(x_t,s,t)dt + \sqrt{\tau \cdot w(t)} d W_t
$$

$v_\theta(x_t,s,t)dt$ is the part you already know: the step our model predicted 

$s_\theta(x_t,s,t)dt$ is a correction. The score $s_\theta$ (which has nothing to do with the sequence s) is computed from an estimate of the starting noise $x_0$ and points away from it, so adding it pulls our step $v_\theta$ further away from the noise. 

$W_t$ adds noise to our step so the model doesn't get too confident too early. $\tau$ is a weighting term for this noise. A small $\tau$ leads to more accuracy but less variety in the predicted structures, while a big one leads to more variety but less accuracy.

$w(t)$ is another weighting term which as $t$ approaches 1 makes the added noise go to zero and reduces the impact of $s_\theta$. The reason behind this construction is to keep many structures reachable early, while correcting errors without disturbing the model later on when it's predicting the fine details of the structure.


The computed $dx_t$ is then added to our current $x_t$. This is repeated many times in the paper the default are 500 steps. 

<details class="seminar-derivation" markdown="1" id="Sampling-Formula">
<summary>Further information on the formulas</summary>

The formula for $w(t)$ looks like this: 

$$
w(t) = \frac{2\cdot(1-t)}{t+\eta}
$$

$\eta$ makes sure there is no division by zero.

The $s_\theta$ formula looks like this:

$$
s_\theta(x_t,s,t) = \frac{t \cdot v_\theta(x_t,s,t)-x_t}{1-t}
$$

$t \cdot v_\theta(x_t,s,t)$ give us an estimate of the already "traveled" distance. By subtracting the current position we get an estimate of the starting point, with a negative sign(thats why it's pointing away from the noise). If we put  $s_\theta$ and $w(t)$ next to each other like in the formula both $1-t$ cancel each other. Without this the score would explode as $t$ approaches $1$.

$$
\frac{1}{2}\cdot \frac{2\cdot(1-t)}{t+\eta} \cdot \frac{t \cdot v_\theta(x_t,s,t)-x_t}{1-t} = \frac{t \cdot v_\theta(x_t,s,t)-x_t}{t+\eta}
$$

</details>

## Results

The authors tested SimpleFold performance on the two major protein folding benchmarks CAMEO22(easier) and CASP14(more difficult). We look at the average TM-score<d-footnote>A well established metric for protein folding performance</d-footnote> in which higher score means better performance.

#### Performance

| Model          | CAMEO22| CASP14 |
|----------------| ------ | ------ |
| AlphaFold2     | 0.863  | 0.845  |
| SimpleFold-3B  | 0.837  | 0.720  |
| SimpleFold-1.6B| 0.835  | 0.712  |
| ESMFold        | 0.853  | 0.701  |

SimpleFold achieves a performance comparable with ESMFold even surpassing it on the more difficult CASP14 benchmark, while still falling behind AlphaFold2's performance in both. You might remember from before that both SimpleFold and ESMFold don't use MSA, which might be the reason behind the performance gap. But ESMFold still uses pair representation and triangle updates. This suggests that SimpleFold is able to learn the information provided by them from data.

The conclusion regarding MSA gets further supported by the folding performance of AlphaFold2 and SimpleFold on proteins with only a few or even no related proteins(i.e orphan and de novo proteins). MSA can hardly help here, which might be the reason that SimpleFold outperforms AlphaFold2 on de novo proteins and has similar performance on orphan proteins.

#### More than one structure?

One of SimpleFold's advantages is that it isn't a deterministic model, which helps it in certain areas of protein folding. 

In MD-ensemble generation, i.e. generating the range of structures a protein moves through, it outperforms it's non finetuned peers (including AlphaFold2) on most metrics. Ironically if you fine tune SimpleFold for this task and then compare it with other finetuned models it gets outperformed by AlphaFlow-MD<d-cite key="pmlr-v235-jing24a"></d-cite> (again a model with MSA) on most metrics. This might again be a sign that the information derived from MSA can yet not be substituted by ESM2.

If you look at multi-state structure generation, i.e. the generation of a few clearly distinguishable 3D structures of the same protein, you see that SimpleFold outperforms its peers in one benchmark, while in the other one the results aren't that clear.

#### Scaling

SimpleFold shows good scaling capabilities. Increasing the model size from 100M to 3B improves model performance in both benchmarks($0.803 \rightarrow 0.837$ in CAMEO22 and $0.611 \rightarrow 0.720$ in CASP14). Up to 1.6B parameters all models were trained on the same data, so most of this improvement comes from model size.

#### Inference runtime

The time is measured in seconds and taken from table 7 of the paper. 64,128,... are the number of amino acids in the chain.

| Model                   | 64     | 128    | 256    | 512    | 1024    |
|-------------------------| ------ | ------ | ------ | ------ | ------- |
| AlphaFold2              | 3.     | 3.7    | 8.0    | 25.5   | 111.5   |
| SimpleFold-3B 200 steps | 14.0   | 14.0   | 15.6   | 27.8   | 44.6    |
| SimpleFold-3B 500 steps | 35.4   | 35.4   | 37.2   | 72.2   | 111.4   |

With 500 steps SimpleFold is almost always slower than AlphaFold2, except for a sequence length of 1024 amino acids, though with 200 steps it is 2.5 times faster there.

For the 700M parameter model the model performance was barely changed by reducing the step number to 200, but we don't have data on this for the 3B model

The paper doesn't mention if the MSA search is included in AlphaFold2's time, with 3 seconds it's unlikely so AlphaFold2's real times might be higher.

## Limitations


#### How knowledge still finds its way into SimpleFold

The training data for the biggest SimpleFold model consists mostly of predictions by AlphaFold2 and ESMFold. That means the domain knowledge which SimpleFold removed from its architecture is still in the training data. The authors addressed this by training a 700M parameter model only on PDB data<d-footnote>Experimentally determined structures, see training chapter</d-footnote> and then used it to generate new data to train a new model. After the second iteration of generating data and training a new model with it, it comes closer to the original performance of the 700M parameter model. 

Unfortunately the authors didn't repeat this for the bigger model so we don't know if the scaling capabilities remain. 

Furthermore ESM2 also provides knowledge that it learned during its own training so SimpleFold doesn't learn all of the domain knowledge by itself.

#### Failure Cases

Even when SimpleFold fails it mostly gets the smaller parts of the protein right, e.g. the spirals you can see in Figure 5, but not how they are positioned relative to each other.

{% include seminar/figure.liquid
   src="/assets/img/simplefold/failure_cases.png"
   wide=true
   alt="Shows the Failure Cases of SimpleFold and ESMFold together with the ground truth. For two of the examples 7SZ2-B and 7WF9-A SimpleFold and ESMFold make similar mistakes"
   caption="**Figure 5 · Failure Cases.** You can see failure cases of SimpleFold where the TM-Score is lower than 0.6, below are the predictions of ESMFold for the same protein and above it the ground truth. Take a close look at the prediction of both models for 7WF9-A and 7SZ2-B. Both predictions look similar but different from the ground truth. Cropped from Figure 11 of Wang et al., [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) <d-cite key='wang_simplefold_2026'></d-cite>"
%}

The authors suspect that the reason for the similar mistakes by SimpleFold and ESMFold lies in their use of ESM2. This would mean that SimpleFold not only inherits knowledge from ESM2 but also its weaknesses.

#### Bitter lesson?

What speaks in favor of it?

- Good scaling capabilities + scaling increases performance
- SimpleFold does not use specialized components, but a general transformer architecture
- It seems to be able to learn some of the domain knowledge from the training data

What speaks against it?

- worse performance than AlphaFold2 on the major benchmarks
- domain knowledge still gets inside via training data and ESM2

{% include seminar/callout.liquid kind="critical" content="SimpleFold still benefits from the components it removed, because they influenced its training data. Whether it scales just as well without this data remains to be shown." %}

## Takeaways

- SimpleFold uses Flow Matching as a generative approach to protein folding. This gives it an edge in predicting ensembles, though it still lags behind AlphaFold2's performance on the two main folding benchmarks
- The domain knowledge it removed from its architecture by not using MSA, pair representation and triangle updates at least to some extent moved into its training data.
- SimpleFold seems to be able to learn most of the knowledge that pair representation and triangle updates provide, while the knowledge MSA provides and SimpleFold is missing might be the reason for the gap between MSA based Models and SimpleFold.

Based on these points, it is fair to say that SimpleFold itself is only partly a confirmation of Sutton's bitter lesson for protein folding. It shows that some parts of the domain knowledge which has been seen as crucial to protein folding before do not have to be built into the architecture, but can be learned from data.
