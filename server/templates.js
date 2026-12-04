// Starter projects shown in the "New project" dialog.

const article = `\\documentclass[11pt]{article}
\\usepackage[utf8]{inputenc}
\\usepackage[T1]{fontenc}
\\usepackage{amsmath, amssymb}
\\usepackage{graphicx}
\\usepackage[margin=1in]{geometry}
\\usepackage{hyperref}

\\title{An Untitled Article}
\\author{Your Name}
\\date{\\today}

\\begin{document}
\\maketitle

\\begin{abstract}
A short summary of the article goes here.
\\end{abstract}

\\section{Introduction}
Welcome to Cuartilla. Edit this file and press \\textbf{Ctrl+Enter} (or \\textbf{Cmd+Enter}) to recompile.

\\section{Some Mathematics}
The Gaussian integral is
\\begin{equation}
  \\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}.
  \\label{eq:gauss}
\\end{equation}
Equation~\\eqref{eq:gauss} is famous. We cite a classic book~\\cite{knuth1984}.

\\section{Conclusion}
Double-click anywhere in the PDF to jump to the matching line of source.

\\bibliographystyle{plain}
\\bibliography{references}

\\end{document}
`;

const bib = `@book{knuth1984,
  author    = {Donald E. Knuth},
  title     = {The {\\TeX}book},
  publisher = {Addison-Wesley},
  year      = {1984}
}
`;

const beamer = `\\documentclass{beamer}
\\usetheme{Madrid}
\\usepackage{amsmath}

\\title{Presentation Title}
\\subtitle{A subtitle}
\\author{Your Name}
\\institute{Your Institution}
\\date{\\today}

\\begin{document}

\\frame{\\titlepage}

\\begin{frame}{Outline}
  \\tableofcontents
\\end{frame}

\\section{Introduction}
\\begin{frame}{Introduction}
  \\begin{itemize}
    \\item First point
    \\item<2-> Second point, revealed on the next slide
    \\item<3-> Third point
  \\end{itemize}
\\end{frame}

\\section{Results}
\\begin{frame}{A Formula}
  \\begin{equation*}
    e^{i\\pi} + 1 = 0
  \\end{equation*}
\\end{frame}

\\end{document}
`;

const reportMain = `\\documentclass[12pt,a4paper]{report}
\\usepackage[utf8]{inputenc}
\\usepackage[T1]{fontenc}
\\usepackage{amsmath, amssymb, amsthm}
\\usepackage{graphicx}
\\usepackage{booktabs}
\\usepackage[margin=2.5cm]{geometry}
\\usepackage{hyperref}

\\title{Thesis Title}
\\author{Your Name}
\\date{\\today}

\\begin{document}
\\maketitle
\\tableofcontents

\\include{chapters/introduction}
\\include{chapters/background}

\\bibliographystyle{plain}
\\bibliography{references}
\\end{document}
`;

const reportIntro = `\\chapter{Introduction}
\\label{ch:intro}

This is the first chapter. Each chapter lives in its own file in the \\texttt{chapters/} folder
and is pulled in with \\verb|\\include|.

Table~\\ref{tab:example} shows an example.

\\begin{table}[h]
  \\centering
  \\begin{tabular}{lrr}
    \\toprule
    Method & Accuracy & Time (s) \\\\
    \\midrule
    Baseline & 0.81 & 12 \\\\
    Ours     & 0.93 & 9  \\\\
    \\bottomrule
  \\end{tabular}
  \\caption{An example table.}
  \\label{tab:example}
\\end{table}
`;

const reportBackground = `\\chapter{Background}
\\label{ch:background}

Related work is discussed here~\\cite{knuth1984}.
`;

const letter = `\\documentclass[11pt]{letter}
\\usepackage[margin=1in]{geometry}

\\signature{Your Name}
\\address{Your Street 1 \\\\ 12345 Your City}

\\begin{document}
\\begin{letter}{Recipient Name \\\\ Their Street 2 \\\\ 54321 Their City}

\\opening{Dear Recipient,}

This is the body of the letter.

\\closing{Kind regards,}

\\end{letter}
\\end{document}
`;

const blank = `\\documentclass{article}

\\begin{document}

Hello, world!

\\end{document}
`;

export const TEMPLATES = {
  blank: { label: 'Blank', description: 'An empty article', files: { 'main.tex': blank } },
  article: {
    label: 'Article',
    description: 'Article with maths, bibliography and hyperlinks',
    files: { 'main.tex': article, 'references.bib': bib },
  },
  report: {
    label: 'Thesis / Report',
    description: 'Multi-file report with chapters',
    files: {
      'main.tex': reportMain,
      'chapters/introduction.tex': reportIntro,
      'chapters/background.tex': reportBackground,
      'references.bib': bib,
    },
  },
  beamer: { label: 'Presentation', description: 'Beamer slides', files: { 'main.tex': beamer } },
  letter: { label: 'Letter', description: 'A formal letter', files: { 'main.tex': letter } },
};
